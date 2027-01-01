import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  computeStationMomentum,
  computeCorridorRollups,
  computeCorridorIntelligence,
  getTopMovers,
  calculateEcologicalImpact,
  neutralizeCsvFormula,
  escapeCsvField,
  formatCorridorReportAsCsv,
  formatCorridorsSummaryAsCsv,
  formatCorridorReportAsJson,
} from '../src/services/corridorIntelligence';
import {
  fetchWithRetry,
  isAbortError,
  isRetryableStatus,
  MAX_RETRIES,
  MAX_RETRY_DELAY_MS,
  MAX_TIMEOUT_MS,
} from '../src/services/fetchWithRetry';
import {
  getBrusselsWeather,
  getWeatherCacheStatus,
  resetWeatherCache,
  parseOpenMeteoResponse,
  buildDeterministicFallbackWeather,
  computeBestRideWindow,
  computeRideabilityScore,
  WEATHER_CACHE_TTL_MS,
} from '../src/services/weatherEngine';
import { I18nProvider, resolveInitialLang, useI18n } from '../src/i18n/useI18n';
import { STATIONS } from '../src/data/stations';
import type { CorridorIntelligenceReport, CorridorRollup, StationMomentum } from '../src/types';

async function withMockFetch<T>(
  mockFetch: (...args: any[]) => Promise<any>,
  fn: () => Promise<T>,
): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const had = Object.prototype.hasOwnProperty.call(g, 'fetch');
  const prev = g.fetch;
  g.fetch = mockFetch;
  try {
    return await fn();
  } finally {
    if (had) {
      g.fetch = prev;
    } else {
      delete g.fetch;
    }
  }
}

function makeOpenMeteoPayload(temperature: number, time = '2026-07-01T12:00') {
  return {
    current: {
      time,
      temperature_2m: temperature,
      apparent_temperature: temperature,
      relative_humidity_2m: 55,
      is_day: 1,
      precipitation: 0,
      rain: 0,
      weather_code: 1,
      cloud_cover: 20,
      wind_speed_10m: 10,
      wind_gusts_10m: 14,
    },
    hourly: {
      time: ['2026-07-01T12:00', '2026-07-01T13:00'],
      temperature_2m: [temperature, temperature + 1],
      precipitation_probability: [10, 10],
      precipitation: [0, 0],
      wind_speed_10m: [10, 12],
      wind_gusts_10m: [14, 16],
      weather_code: [1, 1],
      is_day: [1, 1],
    },
  };
}

describe('[R58] corridorIntelligence deep-audit hardening', () => {
  it('treats whitespace-only cnt_time as null observedAt', () => {
    const station = STATIONS[0];
    const m1 = computeStationMomentum(station, { day_cnt: 100, hour_cnt: 10, cnt_time: '   \t\n  ' });
    assert.equal(m1.observedAt, null);

    const m2 = computeStationMomentum(station, { day_cnt: 100, hour_cnt: 10, cnt_time: '2026-07-01T08:00:00Z' });
    assert.equal(m2.observedAt, '2026-07-01T08:00:00Z');
  });

  it('survives null-prototype and throwing stationId values in rollups and topMovers tie-breakers', () => {
    const nullProtoId = Object.create(null);
    const throwingId = {
      toString() {
        throw new Error('boom');
      },
    };
    const base: Omit<StationMomentum, 'stationId'> = {
      shortLabel: 'Test',
      corridor: STATIONS[0].corridor,
      district: STATIONS[0].district,
      liveDayCount: 500,
      liveHourCount: 50,
      baselineDayCount: 400,
      baselineHourCount: 40,
      dayDeltaPct: 25,
      hourDeltaPct: 25,
      compositeDeltaPct: 25,
      status: 'surge',
      observedAt: null,
    };
    const items: StationMomentum[] = [
      { ...base, stationId: nullProtoId as unknown as string },
      { ...base, stationId: throwingId as unknown as string },
      { ...base, stationId: Symbol('sym') as unknown as string },
      { ...base, stationId: 'ALPHA' },
    ];

    const rollups = computeCorridorRollups(items);
    assert.ok(rollups.length > 0);
    const movers = getTopMovers(items, 4);
    assert.equal(movers.length, 4);
  });

  it('ignores prototype-inherited keys on liveData map', () => {
    const proto = { [STATIONS[0].id]: { day_cnt: 99999, hour_cnt: 9999, cnt_time: '2026-07-01T00:00:00Z' } };
    const inherited = Object.create(proto);
    const report = computeCorridorIntelligence(inherited, { asOfDate: new Date('2026-07-01T12:00:00Z') });
    const match = report.stations.find((s) => s.stationId === STATIONS[0].id);
    assert.ok(match);
    assert.equal(match.liveDayCount, 0);
    assert.equal(match.observedAt, null);
  });

  it('recomputes ecoImpact in CSV summary when provided values are negative or non-finite', () => {
    const badCorridor: CorridorRollup = {
      corridor: 'eu-quarter',
      name: 'European Quarter',
      description: 'Test',
      color: '#000',
      stationCount: 1,
      activeStationCount: 1,
      totalDayCount: 100,
      totalHourCount: 10,
      baselineDayCount: 100,
      deltaPct: 0,
      status: 'normal',
      avgSpeedKmh: 18,
      ecoImpact: {
        totalPassages: 100,
        avgTripKm: 4.2,
        co2GramsPerKm: 171,
        estimatedKmCycled: -50,
        co2AvoidedKg: -10,
        co2AvoidedTonnes: -0.01,
        carCommutesAvoided: -5,
      },
      topStation: null,
      stations: [],
    };
    const expected = calculateEcologicalImpact(100);
    const csv = formatCorridorsSummaryAsCsv([badCorridor]);
    const lines = csv.trim().split('\r\n');
    assert.equal(lines.length, 2);
    const cells = lines[1].split(',');
    assert.equal(Number(cells[10]), expected.estimatedKmCycled);
    assert.equal(Number(cells[11]), expected.co2AvoidedKg);
    assert.equal(Number(cells[12]), expected.carCommutesAvoided);
  });

  it('serializes circular references and BigInt safely in formatCorridorReportAsJson while preserving shared DAG refs', () => {
    const cleanReport = computeCorridorIntelligence({}, { asOfDate: new Date('2026-07-01T12:00:00Z') });
    const cleanParsed = JSON.parse(formatCorridorReportAsJson(cleanReport));
    assert.equal(cleanParsed.schema, 'fb.netdev.be/corridor-intelligence/v1');

    // Circular + BigInt + shared non-circular ref
    const shared = { tag: 'ok', count: BigInt(42) };
    const cyclic: Record<string, unknown> = {
      generatedAt: '2026-07-01T12:00:00Z',
      first: shared,
      second: shared,
    };
    cyclic.self = cyclic;

    const json = formatCorridorReportAsJson(cyclic as unknown as CorridorIntelligenceReport, { pretty: true });
    const parsed = JSON.parse(json);
    assert.equal(parsed.data.first.tag, 'ok');
    assert.equal(parsed.data.first.count, '42');
    assert.equal(parsed.data.second.tag, 'ok');
    assert.equal(parsed.data.second.count, '42');
    assert.equal(parsed.data.self, '[Circular]');
  });

  it('neutralizes formula injection and handles non-finite CSV numbers cleanly', () => {
    assert.equal(neutralizeCsvFormula('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(neutralizeCsvFormula('\u200b@cmd'), "'\u200b@cmd");
    assert.equal(neutralizeCsvFormula('\tcmd'), "'\tcmd");
    assert.equal(escapeCsvField(NaN), '');
    assert.equal(escapeCsvField(Infinity), '');
    assert.equal(escapeCsvField(Object.create(null)), '');
    const csv = formatCorridorReportAsCsv({
      stations: [null as unknown as StationMomentum],
    } as CorridorIntelligenceReport);
    assert.equal(csv.trim().split('\r\n').length, 1);
  });
});

describe('[R58] fetchWithRetry deep-audit hardening', () => {
  it('isAbortError returns false instead of throwing on throwing Proxy/getter', () => {
    const evil = new Proxy({}, {
      get() {
        throw new Error('trap boom');
      },
    });
    assert.equal(isAbortError(evil), false);
    assert.equal(isAbortError(new DOMException('stop', 'AbortError')), true);
    assert.equal(isAbortError(new DOMException('timeout', 'TimeoutError')), false);
  });

  it('survives throwing response.body getter when canceling retryable response', async () => {
    let calls = 0;
    const res = await withMockFetch(
      async () => {
        calls += 1;
        if (calls === 1) {
          return {
            ok: false,
            status: 503,
            get body() {
              throw new Error('detached body getter');
            },
          };
        }
        return { ok: true, status: 200 };
      },
      () => fetchWithRetry('https://example.test/api', {}, { retries: 1, retryDelayMs: 0 }),
    );
    assert.equal(calls, 2);
    assert.equal(res.status, 200);
  });

  it('wraps null-prototype and symbol rejections into Error without throwing TypeError', async () => {
    await withMockFetch(
      async () => {
        throw Object.create(null);
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('https://example.test/null-err', {}, { retries: 0 }),
          (err: unknown) => err instanceof Error && err.message === 'Unknown error',
        );
      },
    );

    await withMockFetch(
      async () => {
        throw Symbol('net-fail');
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('https://example.test/sym-err', {}, { retries: 0 }),
          (err: unknown) => err instanceof Error && err.message === 'net-fail',
        );
      },
    );
  });

  it('preserves prototype-inherited signal when timeoutMs is 0', async () => {
    const controller = new AbortController();
    let receivedSignal: AbortSignal | null | undefined;
    const init = Object.create({ signal: controller.signal });

    await withMockFetch(
      async (_url, reqInit) => {
        receivedSignal = reqInit?.signal;
        return { ok: true, status: 200 };
      },
      () => fetchWithRetry('https://example.test/proto-signal', init, { retries: 0 }),
    );
    assert.equal(receivedSignal, controller.signal);
  });

  it('cleans up timeout timers and abort listeners when caller signal addEventListener throws', async () => {
    const badSignal = {
      aborted: false,
      reason: undefined,
      addEventListener() {
        throw new Error('listener boom');
      },
      removeEventListener() {},
    } as unknown as AbortSignal;

    await withMockFetch(
      async () => ({ ok: true, status: 200 }),
      async () => {
        await assert.rejects(
          () => fetchWithRetry('https://example.test/bad-sig', { signal: badSignal }, { retries: 0, timeoutMs: 500 }),
          /listener boom/,
        );
      },
    );
  });

  it('handles backoff sleep gracefully when signal.addEventListener throws', async () => {
    let calls = 0;
    const badSignal = {
      aborted: false,
      reason: undefined,
      addEventListener() {
        throw new Error('addListener unsupported');
      },
      removeEventListener() {},
    } as unknown as AbortSignal;

    const res = await withMockFetch(
      async () => {
        calls += 1;
        if (calls === 1) return { ok: false, status: 503 };
        return { ok: true, status: 200 };
      },
      () => fetchWithRetry('https://example.test/sleep-fallback', { signal: badSignal }, { retries: 1, retryDelayMs: 50 }),
    );
    assert.equal(calls, 2);
    assert.equal(res.status, 200);
  });

  it('bounds retry constants and rejects non-finite retryable statuses', () => {
    assert.ok(MAX_RETRIES > 0 && MAX_RETRIES <= 10);
    assert.ok(MAX_RETRY_DELAY_MS >= 1000);
    assert.ok(MAX_TIMEOUT_MS >= 1000);
    assert.equal(isRetryableStatus(-Infinity), false);
    assert.equal(isRetryableStatus(500.5), true);
  });
});

describe('[R58] weatherEngine deep-audit hardening', () => {
  beforeEach(() => {
    resetWeatherCache();
  });

  it('does not let a failed newer forceRefresh discard a valid in-flight SWR response', async () => {
    let clock = Date.UTC(2026, 6, 1, 12, 0, 0);

    // Warm cache with 15°C
    const initial = await getBrusselsWeather({
      nowFn: () => clock,
      fetchFn: async () => new Response(JSON.stringify(makeOpenMeteoPayload(15)), { status: 200 }),
    });
    assert.equal(initial.temperature, 15);
    assert.equal(initial.source, 'live');

    // Expire cache so next read triggers SWR
    clock += WEATHER_CACHE_TTL_MS + 1_000;

    let resolveSwr!: (res: Response) => void;
    const swrFetch = async () =>
      new Promise<Response>((resolve) => {
        resolveSwr = resolve;
      });

    const stale = await getBrusselsWeather({
      nowFn: () => clock,
      fetchFn: swrFetch as typeof fetch,
    });
    assert.equal(stale.source, 'stale-cache');
    assert.equal(stale.temperature, 15);

    // While SWR (seq=1) is in flight, a forceRefresh (seq=2) runs and fails
    const forced = await getBrusselsWeather({
      nowFn: () => clock,
      forceRefresh: true,
      fetchFn: async () => new Response('upstream error', { status: 502 }),
    });
    assert.equal(forced.source, 'stale-cache');

    // Now SWR (seq=1) resolves with fresh 23°C — it MUST commit to cache
    resolveSwr(new Response(JSON.stringify(makeOpenMeteoPayload(23)), { status: 200 }));
    await new Promise((r) => setTimeout(r, 15));

    const afterSwr = await getBrusselsWeather({
      nowFn: () => clock,
      fetchFn: async () => {
        throw new Error('should serve from warm cache');
      },
    });
    assert.equal(afterSwr.source, 'cache');
    assert.equal(afterSwr.temperature, 23);
  });

  it('still prevents an older slow SWR from overwriting a newer committed forceRefresh', async () => {
    let clock = Date.UTC(2026, 6, 1, 12, 0, 0);

    await getBrusselsWeather({
      nowFn: () => clock,
      fetchFn: async () => new Response(JSON.stringify(makeOpenMeteoPayload(15)), { status: 200 }),
    });
    clock += WEATHER_CACHE_TTL_MS + 1_000;

    let resolveSwr!: (res: Response) => void;
    await getBrusselsWeather({
      nowFn: () => clock,
      fetchFn: (() => new Promise<Response>((resolve) => { resolveSwr = resolve; })) as typeof fetch,
    });

    const forced = await getBrusselsWeather({
      nowFn: () => clock,
      forceRefresh: true,
      fetchFn: async () => new Response(JSON.stringify(makeOpenMeteoPayload(26)), { status: 200 }),
    });
    assert.equal(forced.temperature, 26);

    // Older SWR resolves afterwards with 19°C — MUST NOT overwrite 26°C
    resolveSwr(new Response(JSON.stringify(makeOpenMeteoPayload(19)), { status: 200 }));
    await new Promise((r) => setTimeout(r, 15));

    const latest = await getBrusselsWeather({
      nowFn: () => clock,
      fetchFn: async () => {
        throw new Error('should serve from warm cache');
      },
    });
    assert.equal(latest.source, 'cache');
    assert.equal(latest.temperature, 26);
  });

  it('handles null options and cancels non-OK response body streams', async () => {
    let canceled = false;
    await withMockFetch(
      async () => ({
        ok: false,
        status: 503,
        body: {
          cancel() {
            canceled = true;
          },
        },
      }),
      async () => {
        const report = await getBrusselsWeather(null as any);
        assert.equal(report.source, 'fallback');
        assert.equal(canceled, true);
      },
    );
  });

  it('handles clock skew backward beyond tolerance and invalid timestamps in cache status and fallback', async () => {
    const baseMs = Date.UTC(2026, 6, 1, 12, 0, 0);
    await getBrusselsWeather({
      nowFn: () => baseMs,
      fetchFn: async () => new Response(JSON.stringify(makeOpenMeteoPayload(20)), { status: 200 }),
    });

    const withinSkew = getWeatherCacheStatus(baseMs - 30_000);
    assert.equal(withinSkew.warm, true);
    assert.equal(withinSkew.stale, false);
    assert.equal(withinSkew.ageSeconds, 0);

    const beyondSkew = getWeatherCacheStatus(baseMs - 90_000);
    assert.equal(beyondSkew.warm, true);
    assert.equal(beyondSkew.stale, true);

    const fallback = buildDeterministicFallbackWeather(NaN);
    assert.equal(fallback.source, 'fallback');
    assert.equal(fallback.hourly.length, 24);
  });

  it('handles extreme NaN/Infinity values cleanly in rideability score, best window, and parser', () => {
    const score = computeRideabilityScore({
      temperature: NaN,
      precipitation: Infinity,
      windSpeed: -Infinity,
      windGusts: NaN,
      weatherCode: 999,
    });
    assert.ok(Number.isFinite(score.score) && score.score >= 0 && score.score <= 100);

    const parsed = parseOpenMeteoResponse({
      current: { temperature_2m: '  ', wind_speed_10m: 'Infinity', is_day: null },
      hourly: { time: ['2026-07-01T12:00Z', '2026-07-01T13:00Z'] },
    });
    assert.ok(Number.isFinite(parsed.temperature));
    assert.ok(Number.isFinite(parsed.windSpeed));
    const window = computeBestRideWindow(parsed.hourly, '2026-07-01T12:00Z');
    assert.ok(window !== null);
  });
});

describe('[R58] useI18n deep-audit hardening', () => {
  it('formatNumber falls back cleanly instead of throwing on invalid Intl options', () => {
    let output = '';
    const Consumer: React.FC = () => {
      const { formatNumber } = useI18n();
      output = [
        formatNumber(1234.5, { minimumFractionDigits: 99 }),
        formatNumber(42, { style: 'currency' } as Intl.NumberFormatOptions),
        formatNumber(-0),
        formatNumber(NaN),
        formatNumber(-Infinity),
      ].join('|');
      return React.createElement('span', null, output);
    };

    renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(Consumer)));
    const parts = output.split('|');
    assert.ok(parts[0].includes('1'));
    assert.equal(parts[1], '42');
    assert.equal(parts[2], '0');
    assert.equal(parts[3], '—');
    assert.equal(parts[4], '—');
  });

  it('resolveInitialLang handles throwing window.location and localStorage proxies safely', () => {
    const origWindow = globalThis.window;
    try {
      (globalThis as any).window = {
        get location() {
          throw new Error('location blocked');
        },
        get localStorage() {
          throw new Error('storage blocked');
        },
      };
      const lang = resolveInitialLang();
      assert.ok(lang === 'en' || lang === 'fr' || lang === 'nl');
    } finally {
      (globalThis as any).window = origWindow;
    }
  });

  it('I18nProvider falls back cleanly for missing translation keys and out-of-range months', () => {
    let captured = '';
    const Consumer: React.FC = () => {
      const { t, getMonthShort, localizeCorridor, localizeMomentum } = useI18n();
      captured = [
        t('nonexistentKeyR58' as any),
        getMonthShort(1.5),
        getMonthShort(-1),
        getMonthShort(12),
        localizeCorridor('__proto__'),
        localizeMomentum('unknown'),
      ].join('|');
      return React.createElement('span', null, captured);
    };

    renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(Consumer)));
    const parts = captured.split('|');
    assert.equal(parts[0], 'nonexistentKeyR58');
    assert.equal(parts[1], '');
    assert.equal(parts[2], '');
    assert.equal(parts[3], '');
    assert.equal(parts[4], '__proto__');
    assert.ok(parts[5].length > 0);
  });
});
