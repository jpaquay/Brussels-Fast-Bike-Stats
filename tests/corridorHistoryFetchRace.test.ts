import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  computeCorridorIntelligence,
  computeCorridorRollups,
  escapeCsvField,
  formatCorridorsSummaryAsCsv,
  neutralizeCsvFormula,
} from '../src/services/corridorIntelligence';
import { fetchWithRetry, isAbortError } from '../src/services/fetchWithRetry';
import {
  computeReconciledStats,
  getAggregatedStats,
  getHistoricalCounts,
  persistDailySnapshotIfNeeded,
  resetAggregatedStatsCacheForTesting,
  sanitizeHistoryRecords,
} from '../src/services/historyStorage';
import type { CorridorId, CorridorRollup, LiveCounterMap, StationMomentum } from '../src/types';

const originalFetch = globalThis.fetch;
const tempFiles: string[] = [];

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetAggregatedStatsCacheForTesting();
  for (const filePath of tempFiles.splice(0)) {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }
});

describe('corridorIntelligence overflow, prototype-pollution & CSV guards', () => {
  it('keeps rollup and network totals finite when multiple stations carry MAX_VALUE counts', () => {
    const makeExtreme = (stationId: string): StationMomentum => ({
      stationId,
      shortLabel: stationId,
      corridor: 'eu-quarter',
      district: 'Brussels-City',
      liveDayCount: Number.MAX_VALUE,
      liveHourCount: Number.MAX_VALUE,
      baselineDayCount: Number.MAX_VALUE,
      baselineHourCount: Number.MAX_VALUE,
      dayDeltaPct: 0,
      hourDeltaPct: 0,
      compositeDeltaPct: 0,
      status: 'normal',
      observedAt: null,
    });

    const rollups = computeCorridorRollups([makeExtreme('CB1142'), makeExtreme('CB1143')]);
    const eu = rollups.find((c) => c.corridor === 'eu-quarter');
    assert.ok(eu);
    assert.equal(Number.isFinite(eu.totalDayCount), true);
    assert.equal(Number.isFinite(eu.totalHourCount), true);
    assert.equal(Number.isFinite(eu.baselineDayCount), true);
    assert.equal(Number.isFinite(eu.deltaPct), true);
  });

  it('ignores inherited prototype properties on liveData and supports null-prototype maps', () => {
    const inherited = Object.create({
      CB1142: { day_cnt: 50_000, hour_cnt: 5_000 },
    }) as LiveCounterMap;
    const inheritedReport = computeCorridorIntelligence(inherited, {
      asOfDate: new Date('2026-06-15T09:00:00Z'),
      seasonalFactor: 1.0,
    });
    assert.equal(inheritedReport.networkTotals.activeStations, 0);
    assert.equal(inheritedReport.networkTotals.dayCount, 0);

    const nullProto = Object.create(null) as LiveCounterMap;
    nullProto.CB1142 = { day_cnt: 5210, hour_cnt: 610 };
    const nullProtoReport = computeCorridorIntelligence(nullProto, {
      asOfDate: new Date('2026-06-15T09:00:00Z'),
      seasonalFactor: 1.0,
    });
    assert.equal(nullProtoReport.networkTotals.activeStations, 1);
    assert.equal(nullProtoReport.networkTotals.dayCount, 5210);
  });

  it('ignores prototype-pollution corridor identifiers in computeCorridorRollups', () => {
    const poisoned = ['__proto__', 'constructor', 'prototype'].map((corridor, idx) => ({
      stationId: `BAD_${idx}`,
      shortLabel: `Bad ${idx}`,
      corridor: corridor as CorridorId,
      district: 'Nowhere',
      liveDayCount: 5000,
      liveHourCount: 500,
      baselineDayCount: 1000,
      baselineHourCount: 100,
      dayDeltaPct: 400,
      hourDeltaPct: 400,
      compositeDeltaPct: 400,
      status: 'surge' as const,
      observedAt: null,
    }));

    const rollups = computeCorridorRollups(poisoned);
    assert.equal(rollups.length, 6);
    assert.ok(rollups.every((c) => c.stationCount === 0 && c.totalDayCount === 0));
  });

  it('safely handles Symbol and null-prototype objects in CSV escaping and recomputes bad ecoImpact', () => {
    const nullObj = Object.create(null);
    assert.equal(neutralizeCsvFormula(nullObj as unknown as string), '');
    assert.equal(neutralizeCsvFormula(Symbol('csv') as unknown as string), '');
    assert.equal(escapeCsvField(nullObj), '');
    assert.equal(escapeCsvField(Symbol('csv')), '');

    const badRollup: CorridorRollup = {
      corridor: 'eu-quarter',
      name: 'EU Quarter',
      description: 'Test',
      color: '#000',
      stationCount: 1,
      activeStationCount: 1,
      totalDayCount: 1000,
      totalHourCount: 100,
      baselineDayCount: 1000,
      deltaPct: 0,
      status: 'normal',
      avgSpeedKmh: 20,
      ecoImpact: [] as unknown as CorridorRollup['ecoImpact'],
      topStation: null,
      stations: [],
    };
    const csv = formatCorridorsSummaryAsCsv([badRollup]);
    const row = csv.trimEnd().split('\r\n')[1];
    assert.ok(row.includes(',4200,718.2,500,'), `Expected recomputed ecoImpact in row: ${row}`);

    const nanEcoCsv = formatCorridorsSummaryAsCsv([
      {
        ...badRollup,
        ecoImpact: {
          ...badRollup.ecoImpact,
          estimatedKmCycled: Number.NaN,
          co2AvoidedKg: Number.POSITIVE_INFINITY,
          carCommutesAvoided: 0,
        },
      },
    ]);
    const nanRow = nanEcoCsv.trimEnd().split('\r\n')[1];
    assert.ok(nanRow.includes(',4200,718.2,500,'), `Expected recomputed ecoImpact for NaN/Inf in row: ${nanRow}`);
  });
});

describe('fetchWithRetry race isolation, backoff bounds & synchronous failure cleanup', () => {
  it('caps omitted default retryDelayMs when maxDelayMs is smaller than 250ms', async () => {
    let calls = 0;
    const start = Date.now();
    globalThis.fetch = (async () => {
      calls += 1;
      return { ok: false, status: 503 } as Response;
    }) as typeof fetch;

    const res = await fetchWithRetry('/api/default-delay-cap', {}, { retries: 2, maxDelayMs: 15 });
    const elapsed = Date.now() - start;
    assert.equal(res.status, 503);
    assert.equal(calls, 3);
    assert.ok(elapsed < 300, `Expected maxDelayMs to bound default delay, elapsed=${elapsed}ms`);
  });

  it('isolates concurrent AbortControllers so aborting one request never affects another', async () => {
    const abortA = new AbortController();
    const abortB = new AbortController();

    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      return new Promise<Response>((resolve, reject) => {
        if (target.endsWith('/a')) {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted A');
            err.name = 'AbortError';
            reject(err);
          });
          queueMicrotask(() => abortA.abort());
        } else {
          setTimeout(() => resolve({ ok: true, status: 200 } as Response), 15);
        }
      });
    }) as typeof fetch;

    const [resA, resB] = await Promise.allSettled([
      fetchWithRetry('/api/a', { signal: abortA.signal }, { retries: 2, retryDelayMs: 0 }),
      fetchWithRetry('/api/b', { signal: abortB.signal }, { retries: 2, retryDelayMs: 0 }),
    ]);

    assert.equal(resA.status, 'rejected');
    assert.equal(isAbortError((resA as PromiseRejectedResult).reason), true);
    assert.equal(resB.status, 'fulfilled');
    assert.equal((resB as PromiseFulfilledResult<Response>).value.ok, true);
  });

  it('cancels retryable response body and rejects immediately if caller aborts during 503 settlement', async () => {
    const controller = new AbortController();
    let calls = 0;
    let cancelled = 0;

    globalThis.fetch = (async () => {
      calls += 1;
      controller.abort();
      return {
        ok: false,
        status: 503,
        body: {
          cancel: () => {
            cancelled += 1;
            return Promise.resolve();
          },
        },
      } as unknown as Response;
    }) as typeof fetch;

    await assert.rejects(
      () => fetchWithRetry('/api/abort-after-503', { signal: controller.signal }, { retries: 3, retryDelayMs: 0 }),
      (err: unknown) => isAbortError(err),
    );
    assert.equal(calls, 1);
    assert.equal(cancelled, 1);
  });

  it('retries synchronous fetch throws and cleans up listeners', async () => {
    let calls = 0;
    let added = 0;
    let removed = 0;
    const listeners = new Set<EventListenerOrEventListenerObject>();
    const signal = {
      aborted: false,
      addEventListener(_t: string, l: EventListenerOrEventListenerObject) {
        added += 1;
        listeners.add(l);
      },
      removeEventListener(_t: string, l: EventListenerOrEventListenerObject) {
        if (listeners.delete(l)) removed += 1;
      },
    } as unknown as AbortSignal;

    globalThis.fetch = (() => {
      calls += 1;
      if (calls === 1) throw new TypeError('sync transport error');
      return Promise.resolve({ ok: true, status: 200 } as Response);
    }) as typeof fetch;

    const res = await fetchWithRetry(
      '/api/sync-throw',
      { signal },
      { retries: 1, retryDelayMs: 0, timeoutMs: 50 },
    );
    assert.equal(res.ok, true);
    assert.equal(calls, 2);
    assert.equal(listeners.size, 0);
    assert.equal(removed, added);
  });

  it('retries once on timeout then cancels immediately if caller aborts on second attempt', async () => {
    const controller = new AbortController();
    let calls = 0;

    globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
      calls += 1;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
        if (calls === 2) {
          queueMicrotask(() => controller.abort());
        }
      });
    }) as typeof fetch;

    await assert.rejects(
      () => fetchWithRetry('/api/timeout-then-abort', { signal: controller.signal }, { retries: 3, timeoutMs: 20, retryDelayMs: 0 }),
      (err: unknown) => isAbortError(err),
    );
    assert.equal(calls, 2);
  });
});

describe('historyStorage prototype-pollution, overflow, quota & corrupt cache recovery', () => {
  it('strips JSON.parse prototype-pollution keys, normalizes -0, and rejects oversized counts', () => {
    const parsed = JSON.parse(
      '{"__proto__":{"featureID":"CB1101","count_date":"2026-07-01","count":999},' +
      '"constructor":{"featureID":"CB1101","count_date":"2026-07-01","count":999},' +
      '"prototype":{"featureID":"CB1101","count_date":"2026-07-01","count":999},' +
      '"huge":{"featureID":"CB1101","count_date":"2026-07-01","count":1e12},' +
      '"ok":{"featureID":"CB1101","count_date":"2026-07-01","count":123}}',
    ) as Record<string, unknown>;
    parsed.negZero = { featureID: 'CB1101', count_date: '2026-07-01', count: -0 };
    parsed.series = [-0, 50, 1e12, 75];

    const clean = sanitizeHistoryRecords(parsed, 'CB1142');
    assert.deepEqual(Object.keys(clean).sort(), ['negZero', 'ok', 'series']);
    assert.equal(Object.is(clean.negZero.count, 0), true);
    assert.deepEqual(clean.series, [0, 50, 75]);
    assert.equal(Object.is((clean.series as unknown as number[])[0], 0), true);
    assert.equal(Object.prototype.hasOwnProperty.call(clean, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(clean, 'huge'), false);
  });

  it('ignores prototype keys and prevents Infinity/spike poisoning in computeReconciledStats', () => {
    const poisoned = JSON.parse(
      '{"__proto__":{"day_cnt":70000,"hour_cnt":5000,"year_cnt":500000},' +
      '"constructor":{"day_cnt":70000,"hour_cnt":5000},' +
      '"prototype":{"day_cnt":70000,"hour_cnt":5000}}',
    ) as Record<string, unknown>;
    const cleanStats = computeReconciledStats(poisoned);
    assert.ok(cleanStats.topRecordDays.every((d) => d.count !== 70000));
    assert.equal(Number.isFinite(cleanStats.ytdTotal), true);

    const overflowStats = computeReconciledStats({
      CB1142: { day_cnt: Number.MAX_VALUE, hour_cnt: Number.MAX_VALUE },
      CB1101: { day_cnt: Number.MAX_VALUE, hour_cnt: Number.MAX_VALUE },
    });
    assert.equal(Number.isFinite(overflowStats.ytdTotal), true);
    assert.equal(Number.isFinite(overflowStats.currentMonthMtd), true);
    assert.ok(overflowStats.topRecordDays.every((d) => Number.isFinite(d.count) && d.count <= 10_000_000));
  });

  it('sanitizes prototype keys and non-finite fields when persisting daily snapshots', async () => {
    const todaySnap = path.join(process.cwd(), 'data', 'snapshots', `${new Date().toISOString().slice(0, 10)}.json`);
    const hadPrev = fs.existsSync(todaySnap);
    const prevContent = hadPrev ? fs.readFileSync(todaySnap, 'utf-8') : null;
    try {
      if (hadPrev) fs.unlinkSync(todaySnap);
      const poisoned = JSON.parse(
        '{"__proto__":{"year_cnt":500000,"day_cnt":50000},' +
        '"constructor":{"year_cnt":500000,"day_cnt":50000},' +
        '"CB1142":{"year_cnt":120000,"day_cnt":4200,"hour_cnt":-5,"cnt_time":"2026-07-01T10:00:00Z"},' +
        '"BAD":"not-an-object"}',
      ) as Record<string, unknown>;
      poisoned.CB1101 = { year_cnt: Number.MAX_VALUE, day_cnt: Number.NaN, hour_cnt: Number.POSITIVE_INFINITY };

      await persistDailySnapshotIfNeeded(poisoned);
      assert.equal(fs.existsSync(todaySnap), true);

      const written = JSON.parse(fs.readFileSync(todaySnap, 'utf-8'));
      assert.equal(Number.isFinite(written.totalYearCnt), true);
      assert.equal(written.totalDayCnt, 4200);
      assert.equal(Object.prototype.hasOwnProperty.call(written.counters, '__proto__'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(written.counters, 'constructor'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(written.counters, 'BAD'), false);
      assert.equal(written.counters.CB1142.hour_cnt, 0);
      assert.equal(written.counters.CB1101.day_cnt, 0);
      assert.equal(written.counters.CB1101.hour_cnt, 0);
    } finally {
      if (hadPrev && prevContent !== null) {
        fs.writeFileSync(todaySnap, prevContent, 'utf-8');
      } else if (fs.existsSync(todaySnap)) {
        fs.unlinkSync(todaySnap);
      }
    }
  });

  it('rejects and unlinks aggregated disk caches with malformed inner entries', async () => {
    const aggFile = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
    tempFiles.push(aggFile);
    fs.mkdirSync(path.dirname(aggFile), { recursive: true });

    globalThis.fetch = (async () => {
      throw new Error('Offline test');
    }) as typeof fetch;

    const baseline = computeReconciledStats(null);
    const badVariants: unknown[] = [
      { ...baseline, dottedScatterData: new Array(12).fill(null) },
      { ...baseline, dayOfWeekAverage: baseline.dayOfWeekAverage.slice(0, 6) },
      { ...baseline, perYearTotals: [{ year: '2026', total: 'bad' }] },
      { ...baseline, topRecordDays: [{ date: '2026-99-99', count: 100 }] },
      { ...baseline, topRecordDays: [{ date: '2026-07-01', count: 1e12 }] },
    ];

    for (const variant of badVariants) {
      resetAggregatedStatsCacheForTesting();
      fs.writeFileSync(aggFile, JSON.stringify(variant), 'utf-8');
      const result = await getAggregatedStats(null);
      assert.equal(result.source, 'reconciled');
      assert.equal(result.dayOfWeekAverage.length, 7);
    }
  });

  it('handles concurrent live history fetches and leaves no leftover atomic .tmp files', async () => {
    const startDate = '20220501';
    const endDate = '20220502';
    const historyDir = path.join(process.cwd(), 'data', 'history');
    const savedFile = path.join(historyDir, `CB1142_${startDate}_${endDate}.json`);
    tempFiles.push(savedFile);
    if (fs.existsSync(savedFile)) fs.unlinkSync(savedFile);

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: {
            'CB1142_2022-05-01': { featureID: 'CB1142', count_date: '2022-05-01', count: 3100 },
            'CB1142_2022-05-02': { featureID: 'CB1142', count_date: '2022-05-02', count: 3200 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const results = await Promise.all([
      getHistoricalCounts('CB1142', startDate, endDate),
      getHistoricalCounts('CB1142', startDate, endDate),
      getHistoricalCounts('CB1142', startDate, endDate),
    ]);

    assert.ok(results.every((r) => r.meta.recordCount === 2));
    assert.ok(results.every((r) => r.data['CB1142_2022-05-01'].count === 3100));
    await new Promise((resolve) => setTimeout(resolve, 40));

    const leftovers = fs
      .readdirSync(historyDir)
      .filter((name) => name.includes(`CB1142_${startDate}_${endDate}.json`) && name.endsWith('.tmp'));
    assert.deepEqual(leftovers, []);
  });
});
