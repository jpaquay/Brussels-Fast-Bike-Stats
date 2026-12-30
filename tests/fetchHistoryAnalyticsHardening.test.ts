import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  MAX_RETRIES,
  MAX_RETRY_DELAY_MS,
  MAX_TIMEOUT_MS,
  fetchWithRetry,
  isAbortError,
  isRetryableStatus,
} from '../src/services/fetchWithRetry';
import {
  MAX_HISTORY_RECORDS,
  computeReconciledStats,
  getAggregatedStats,
  getHistoricalCounts,
  isQuotaError,
  pruneCacheDirIfNeeded,
  resetAggregatedStatsCacheForTesting,
  runFullBackfill,
  sanitizeDateRange,
  sanitizeHistoryRecords,
} from '../src/services/historyStorage';
import {
  type GA4EventName,
  isLikelyPii,
  sanitizeAnalyticsParams,
  sanitizeAnalyticsValue,
  setAnalyticsContext,
  trackEvent,
} from '../src/services/analytics';

const originalFetch = globalThis.fetch;
const tempFiles: string[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetAggregatedStatsCacheForTesting();
  for (const filePath of tempFiles.splice(0)) {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }
  for (const dirPath of tempDirs.splice(0)) {
    if (fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  }
});

describe('fetchWithRetry hardening (bounds, malformed responses, timer/listener cleanup)', () => {
  it('exports sensible retry/delay/timeout bounds and clamps invalid status inputs', () => {
    assert.ok(MAX_RETRIES >= 1 && MAX_RETRIES <= 10);
    assert.ok(MAX_RETRY_DELAY_MS >= 1000 && MAX_RETRY_DELAY_MS <= 60_000);
    assert.ok(MAX_TIMEOUT_MS >= 10_000 && MAX_TIMEOUT_MS <= 300_000);

    assert.equal(isRetryableStatus(NaN), false);
    assert.equal(isRetryableStatus(Infinity), false);
    assert.equal(isRetryableStatus(-Infinity), false);
    assert.equal(isRetryableStatus('503' as unknown as number), false);
  });

  it('caps oversized retries and handles NaN, Infinity, and negative retries deterministically', async () => {
    let infCalls = 0;
    globalThis.fetch = (async () => {
      infCalls += 1;
      return { ok: false, status: 503 };
    }) as unknown as typeof fetch;

    const infRes = await fetchWithRetry('/api/cap', {}, { retries: Infinity, retryDelayMs: 0 });
    assert.equal(infRes.status, 503);
    assert.equal(infCalls, 2); // non-finite Infinity falls back safely to default retries = 1 -> 2 attempts

    let nanCalls = 0;
    globalThis.fetch = (async () => {
      nanCalls += 1;
      return { ok: false, status: 503 };
    }) as unknown as typeof fetch;
    await fetchWithRetry('/api/nan', {}, { retries: NaN, retryDelayMs: NaN, timeoutMs: NaN });
    assert.equal(nanCalls, 2); // default retries = 1 -> 2 attempts

    let negCalls = 0;
    globalThis.fetch = (async () => {
      negCalls += 1;
      return { ok: false, status: 503 };
    }) as unknown as typeof fetch;
    await fetchWithRetry('/api/neg', {}, { retries: -5, retryDelayMs: -10, timeoutMs: -50 });
    assert.equal(negCalls, 1); // clamped to 0 retries -> 1 attempt

    let hugeCalls = 0;
    globalThis.fetch = (async () => {
      hugeCalls += 1;
      return { ok: false, status: 500 };
    }) as unknown as typeof fetch;
    await fetchWithRetry('/api/huge', {}, { retries: 999, retryDelayMs: 0 });
    assert.equal(hugeCalls, MAX_RETRIES + 1);
  });

  it('handles null/non-object init and options safely', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return { ok: true, status: 200 };
    }) as unknown as typeof fetch;

    const res = await fetchWithRetry(
      '/api/safe',
      null as unknown as RequestInit,
      null as unknown as undefined,
    );
    assert.equal(res.ok, true);
    assert.equal(calls, 1);
  });

  it('bounds exponential backoff delay using maxDelayMs and rejects Infinity retryDelayMs cleanly', async () => {
    let calls = 0;
    const start = Date.now();
    globalThis.fetch = (async () => {
      calls += 1;
      return { ok: false, status: 503 };
    }) as unknown as typeof fetch;

    await fetchWithRetry(
      '/api/backoff',
      {},
      { retries: 2, retryDelayMs: 5000, maxDelayMs: 15 },
    );
    const elapsed = Date.now() - start;
    assert.equal(calls, 3);
    assert.ok(elapsed < 500, `Expected maxDelayMs to cap backoff, elapsed=${elapsed}ms`);
  });

  it('retries malformed fetch responses (null, undefined, primitive) and throws TypeError after cap', async () => {
    for (const badResponse of [null, undefined, 'not-a-response', 42]) {
      let calls = 0;
      globalThis.fetch = (async () => {
        calls += 1;
        return badResponse as unknown as Response;
      }) as typeof fetch;

      await assert.rejects(
        () => fetchWithRetry('/api/malformed', {}, { retries: 1, retryDelayMs: 0 }),
        (err: unknown) => err instanceof TypeError,
      );
      assert.equal(calls, 2);
    }
  });

  it('cancels unconsumed retryable response bodies before retrying', async () => {
    let calls = 0;
    let cancelled = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) {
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
      }
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;

    const res = await fetchWithRetry('/api/cancel-body', {}, { retries: 1, retryDelayMs: 0 });
    assert.equal(res.ok, true);
    assert.equal(calls, 2);
    assert.equal(cancelled, 1);
  });

  it('clears per-attempt timeout before backoff sleep so timeout never fires during sleep', async () => {
    let calls = 0;
    let attempt1AbortedDuringSleep = false;
    globalThis.fetch = (async (_url: string, init?: { signal?: AbortSignal }) => {
      calls += 1;
      if (calls === 1) {
        const sig = init?.signal;
        sig?.addEventListener('abort', () => {
          attempt1AbortedDuringSleep = true;
        });
        return { ok: false, status: 503 } as Response;
      }
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;

    const res = await fetchWithRetry(
      '/api/timer-cleanup',
      {},
      { retries: 1, timeoutMs: 25, retryDelayMs: 60 },
    );
    assert.equal(res.ok, true);
    assert.equal(calls, 2);
    assert.equal(attempt1AbortedDuringSleep, false, 'Attempt timeout must be cleared before backoff sleep');
  });

  it('removes caller AbortSignal listeners on completion, retry, and abort (zero listener leaks)', async () => {
    let added = 0;
    let removed = 0;
    const listeners = new Set<EventListenerOrEventListenerObject>();
    const fakeSignal = {
      aborted: false,
      reason: undefined as unknown,
      addEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
        added += 1;
        listeners.add(listener);
      },
      removeEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
        if (listeners.delete(listener)) removed += 1;
      },
    } as unknown as AbortSignal;

    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 502 } as Response;
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;

    const res = await fetchWithRetry(
      '/api/listener-leak',
      { signal: fakeSignal },
      { retries: 1, timeoutMs: 100, retryDelayMs: 10 },
    );
    assert.equal(res.ok, true);
    assert.equal(listeners.size, 0, 'All abort listeners must be cleaned up');
    assert.equal(removed, added);
  });

  it('normalizes already-aborted signal with non-Error reason to AbortError without calling fetch', async () => {
    const controller = new AbortController();
    controller.abort('user navigated away');
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;

    await assert.rejects(
      () => fetchWithRetry('/api/already-aborted', { signal: controller.signal }, { retries: 2 }),
      (err: unknown) => isAbortError(err),
    );
    assert.equal(calls, 0);
  });
});

describe('historyStorage hardening (quota handling, entry caps, corrupt JSON recovery)', () => {
  it('detects disk/storage quota errors accurately', () => {
    assert.equal(isQuotaError({ code: 'ENOSPC' }), true);
    assert.equal(isQuotaError({ code: 'EDQUOT' }), true);
    assert.equal(isQuotaError({ name: 'QuotaExceededError' }), true);
    assert.equal(isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), true);
    assert.equal(isQuotaError(new Error('network error')), false);
    assert.equal(isQuotaError({ code: 'ENOENT' }), false);
    assert.equal(isQuotaError(null), false);
    assert.equal(isQuotaError('ENOSPC'), false);
  });

  it('sanitizes history records against prototype keys, bad dates, NaN/Infinity/negative counts, and caps entries', () => {
    const raw: Record<string, unknown> = Object.create(null);
    raw['__proto__'] = { featureID: 'CB1101', count_date: '2026-07-01', count: 100 };
    raw['constructor'] = { featureID: 'CB1101', count_date: '2026-07-01', count: 100 };
    raw['prototype'] = { featureID: 'CB1101', count_date: '2026-07-01', count: 100 };
    raw.badDate = { featureID: 'CB1101', count_date: '2026-02-30', count: 500 };
    raw.badCountNaN = { featureID: 'CB1101', count_date: '2026-07-01', count: NaN };
    raw.badCountInf = { featureID: 'CB1101', count_date: '2026-07-01', count: Infinity };
    raw.badCountNeg = { featureID: 'CB1101', count_date: '2026-07-01', count: -10 };
    raw.nonObj = 'invalid';
    raw.valid = { featureID: 'UNKNOWN_ID', count_date: '2026-07-01', count: 1234.6 };
    raw.series = [120, NaN, -5, Infinity, 145.4];
    raw.badSeries = [NaN, -1, 'x'];

    const clean = sanitizeHistoryRecords(raw, 'CB1142');
    assert.deepEqual(Object.keys(clean).sort(), ['series', 'valid']);
    assert.deepEqual(clean.valid, {
      featureID: 'CB1142',
      count_date: '2026-07-01',
      count: 1235,
    });
    assert.deepEqual(clean.series, [120, 145]);

    assert.deepEqual(sanitizeHistoryRecords(null, 'CB1101'), {});
    assert.deepEqual(sanitizeHistoryRecords([], 'CB1101'), {});

    // Enforce MAX_HISTORY_RECORDS cap
    const oversized: Record<string, unknown> = {};
    for (let i = 0; i < MAX_HISTORY_RECORDS + 250; i++) {
      oversized[`k${i}`] = { featureID: 'CB1101', count_date: '2026-07-01', count: i };
    }
    const capped = sanitizeHistoryRecords(oversized, 'CB1101');
    assert.equal(Object.keys(capped).length, MAX_HISTORY_RECORDS);
  });

  it('prunes oldest cache files down to cap while preserving protected files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfbs-prune-'));
    tempDirs.push(dir);

    const protectedPath = path.join(dir, 'aggregated-stats-v2.json');
    fs.writeFileSync(protectedPath, '{}', 'utf-8');
    const oldTime = new Date(Date.UTC(2025, 0, 1));
    fs.utimesSync(protectedPath, oldTime, oldTime);

    for (let i = 0; i < 5; i++) {
      const f = path.join(dir, `CB1101_2025010${i + 1}_2025010${i + 1}.json`);
      fs.writeFileSync(f, '{}', 'utf-8');
      const t = new Date(Date.UTC(2025, 0, i + 2));
      fs.utimesSync(f, t, t);
    }

    const removed = pruneCacheDirIfNeeded(dir, 2);
    assert.equal(removed, 3);
    const remaining = fs.readdirSync(dir).sort();
    assert.deepEqual(remaining, [
      'CB1101_20250104_20250104.json',
      'CB1101_20250105_20250105.json',
      'aggregated-stats-v2.json',
    ]);
  });

  it('removes corrupt local history and aggregated cache files and recovers cleanly', async () => {
    const startDate = '20200601';
    const endDate = '20200602';
    const corruptHistory = path.join(process.cwd(), 'data', 'history', `CB1101_${startDate}_${endDate}.json`);
    const aggFile = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
    tempFiles.push(corruptHistory, aggFile);

    fs.mkdirSync(path.dirname(corruptHistory), { recursive: true });
    fs.writeFileSync(corruptHistory, '{not-json!!!', 'utf-8');
    fs.writeFileSync(
      aggFile,
      JSON.stringify({
        schemaVersion: 'v2-verified-2026',
        currentMonthName: 'Dec',
        dottedScatterData: new Array(12).fill({}),
        perYearTotals: [{ year: '2026', total: 100 }],
        ytdTotal: 100,
        projectedFullYear: 200,
        // missing topRecordDays/dayOfWeekAverage/weekdayAvg -> must be rejected and recovered
      }),
      'utf-8',
    );

    globalThis.fetch = (async () => {
      throw new Error('Offline test');
    }) as typeof fetch;

    const hist = await getHistoricalCounts('CB1101', startDate, endDate);
    assert.equal(hist.source, 'synthetic');
    assert.equal(fs.existsSync(corruptHistory), false, 'Corrupt history cache file should be unlinked');

    const stats = await getAggregatedStats(null);
    assert.equal(stats.source, 'reconciled');
    assert.ok(Array.isArray(stats.topRecordDays));
    assert.ok(Number.isFinite(stats.weekdayAvg));
  });

  it('sanitizes live API history payload and falls back to synthetic when all records are invalid', async () => {
    const startDate = '20200701';
    const endDate = '20200702';
    const savedPath = path.join(process.cwd(), 'data', 'history', `CB1142_${startDate}_${endDate}.json`);
    tempFiles.push(savedPath);
    if (fs.existsSync(savedPath)) fs.unlinkSync(savedPath);

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: {
            bad: { featureID: 'CB1142', count_date: '2020-99-99', count: 500 },
            neg: { featureID: 'CB1142', count_date: '2020-07-01', count: -10 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const fallback = await getHistoricalCounts('CB1142', startDate, endDate);
    assert.equal(fallback.source, 'synthetic');

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: {
            bad: { featureID: 'CB1142', count_date: '2020-07-01', count: -1 },
            ok: { featureID: 'CB1142', count_date: '2020-07-01', count: 3456.4 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const live = await getHistoricalCounts('CB1142', startDate, endDate);
    assert.equal(live.source, 'live');
    assert.equal(live.meta.recordCount, 1);
    assert.equal(live.data.ok.count, 3456);
    assert.equal(live.data.bad, undefined);
    await new Promise((r) => setTimeout(r, 25));
  });

  it('rejects non-string sanitizeDateRange inputs and malformed runFullBackfill inputs', async () => {
    const defaults = sanitizeDateRange(undefined, undefined);
    const badTypes = sanitizeDateRange(
      20250101 as unknown as string,
      { toString: () => '20250110' } as unknown as string,
    );
    assert.deepEqual(badTypes, defaults);

    await runFullBackfill(null as unknown as string[]);
    await runFullBackfill([null as unknown as string, '' as string]);
  });

  it('ignores corrupted huge snapshot counts (> 10,000,000) in computeReconciledStats', () => {
    const snapDir = path.join(process.cwd(), 'data', 'snapshots');
    fs.mkdirSync(snapDir, { recursive: true });
    const hugeSnap = path.join(snapDir, '2026-07-10-huge-test.json');
    tempFiles.push(hugeSnap);
    fs.writeFileSync(hugeSnap, JSON.stringify({ date: '2026-07-10', totalDayCnt: 1e12 }), 'utf-8');

    const stats = computeReconciledStats(undefined);
    assert.ok(stats.topRecordDays.every((d) => d.date !== '2026-07-10'));
    assert.ok(stats.topRecordDays.every((d) => d.count <= 10_000_000));
  });
});

describe('analytics sanitization hardening (NaN/Infinity, whitespace bypass, PII guards)', () => {
  it('detects email, JWT, and IPv4 PII patterns without flagging normal cycling IDs', () => {
    assert.equal(isLikelyPii('alice@example.com'), true);
    assert.equal(isLikelyPii('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0'), true);
    assert.equal(isLikelyPii('192.168.1.42'), true);

    assert.equal(isLikelyPii('cb1142'), false);
    assert.equal(isLikelyPii('eu-quarter'), false);
    assert.equal(isLikelyPii('2026-07-01'), false);
    assert.equal(isLikelyPii('v2.1.0'), false);
    assert.equal(isLikelyPii(''), false);
  });

  it('closes filter_type whitespace bypass and redacts NaN/Infinity search filter values to cleared', () => {
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: '  SEARCH  ',
        filter_value: 'Rue de la Loi 130',
      }),
      { filter_type: 'search', filter_value: 'active' },
    );

    for (const nonFinite of [NaN, Infinity, -Infinity]) {
      assert.deepEqual(
        sanitizeAnalyticsParams('map_filter_change', {
          filter_type: 'search',
          filter_value: nonFinite,
        }),
        { filter_type: 'search', filter_value: 'cleared' },
      );
    }
  });

  it('drops PII values from allowlisted params, rejects rogue events and arrays, and guards setAnalyticsContext', () => {
    assert.deepEqual(
      sanitizeAnalyticsParams('rogue_event' as GA4EventName, { tab_name: 'dashboard' }),
      {},
    );
    assert.deepEqual(
      sanitizeAnalyticsParams('tab_switch', ['dashboard'] as unknown as Record<string, unknown>),
      {},
    );

    assert.deepEqual(
      sanitizeAnalyticsParams('station_open', {
        station_id: 'alice@example.com',
        corridor_id: '10.0.0.1',
        source_surface: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0',
      }),
      {},
    );

    // Direct sanitizeAnalyticsValue contract preserved
    assert.equal(sanitizeAnalyticsValue('User@Example.com! '), 'user-example.com-');
    assert.equal(sanitizeAnalyticsValue(NaN), '');
    assert.equal(sanitizeAnalyticsValue(Infinity), '');
    assert.equal(sanitizeAnalyticsValue(-Infinity), '');

    const ctxCalls: Array<Record<string, string>> = [];
    const trackCalls: Array<{ name: string; params: Record<string, string> }> = [];
    const prevWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = {
      ndSetContext: (ctx: Record<string, string>) => ctxCalls.push(ctx),
      ndTrack: (name: string, params: Record<string, string>) => trackCalls.push({ name, params }),
    };

    try {
      setAnalyticsContext(['fr'] as unknown as { ui_lang: 'fr' });
      setAnalyticsContext({ ui_lang: 'user@example.com' as 'en', tab_name: NaN as unknown as string });
      assert.equal(ctxCalls.length, 0);

      trackEvent('station_open', {
        station_id: 'CB1142',
        corridor_id: 'alice@example.com',
      });
      assert.deepEqual(trackCalls, [
        { name: 'station_open', params: { station_id: 'cb1142' } },
      ]);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
    }
  });
});
