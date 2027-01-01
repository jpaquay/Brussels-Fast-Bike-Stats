import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  fetchWithRetry,
  isAbortError,
} from '../src/services/fetchWithRetry';
import {
  computeReconciledStats,
  getAggregatedStats,
  getHistoricalCounts,
  isQuotaError,
  pruneCacheDirIfNeeded,
  resetAggregatedStatsCacheForTesting,
} from '../src/services/historyStorage';
import {
  getBrusselsWeather,
  getCachedWeatherSnapshot,
  resetWeatherCache,
} from '../src/services/weatherEngine';

const originalFetch = globalThis.fetch;
const originalStatSync = fs.statSync;
const tempDirs: string[] = [];

const mutableFs = fs as { statSync: typeof fs.statSync };

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  mutableFs.statSync = originalStatSync;
  resetWeatherCache();
  resetAggregatedStatsCacheForTesting();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('[BFBS-HARDEN-R77] fetchWithRetry concurrent abort TOCTOU & reason-getter safety', () => {
  it('aborts backoff sleep immediately when signal flips aborted during addEventListener registration', async () => {
    let calls = 0;
    let backoffAborted = false;
    let addListenerCalls = 0;

    const toctouSignal = {
      get aborted() {
        return backoffAborted;
      },
      reason: 'cancelled-during-backoff-register',
      addEventListener() {
        addListenerCalls += 1;
        // Flip aborted synchronously inside addEventListener (missed by pre-check)
        backoffAborted = true;
      },
      removeEventListener() {},
    } as unknown as AbortSignal;

    globalThis.fetch = (async () => {
      calls += 1;
      return { ok: false, status: 503 } as unknown as Response;
    }) as typeof fetch;

    const start = Date.now();
    await assert.rejects(
      () => fetchWithRetry('/api/example', { signal: toctouSignal }, { retries: 2, retryDelayMs: 5000 }),
      (err: unknown) => isAbortError(err),
    );
    const elapsedMs = Date.now() - start;

    assert.equal(calls, 1);
    assert.equal(addListenerCalls, 1);
    assert.ok(elapsedMs < 1000, `Expected immediate abort in sleepWithAbort, got ${elapsedMs}ms`);
  });

  it('handles throwing getters on signal.reason for pre-aborted signals without masking AbortError', async () => {
    let calls = 0;
    const hostileSignal = {
      aborted: true,
      get reason() {
        throw new Error('reason getter boom');
      },
      addEventListener() {},
      removeEventListener() {},
    } as unknown as AbortSignal;

    globalThis.fetch = (async () => {
      calls += 1;
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    await assert.rejects(
      () => fetchWithRetry('/api/example', { signal: hostileSignal }, { retries: 1, retryDelayMs: 0 }),
      (err: unknown) => isAbortError(err),
    );
    assert.equal(calls, 0);
  });

  it('still aborts the in-flight attemptController when callerSignal.reason throws during mid-request abort', async () => {
    let calls = 0;
    let attemptAborted = false;
    let abortHandler: (() => void) | null = null;
    let abortedFlag = false;

    const hostileSignal = {
      get aborted() {
        return abortedFlag;
      },
      get reason() {
        throw new Error('reason getter boom');
      },
      addEventListener(_type: string, handler: () => void) {
        abortHandler = handler;
      },
      removeEventListener() {
        abortHandler = null;
      },
    } as unknown as AbortSignal;

    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls += 1;
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          attemptAborted = true;
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
        queueMicrotask(() => {
          abortedFlag = true;
          abortHandler?.();
        });
      });
    }) as typeof fetch;

    await assert.rejects(
      () =>
        fetchWithRetry(
          '/api/example',
          { signal: hostileSignal },
          { retries: 3, retryDelayMs: 50, timeoutMs: 2000 },
        ),
      (err: unknown) => isAbortError(err),
    );

    assert.equal(calls, 1);
    assert.equal(attemptAborted, true);
  });
});

describe('[BFBS-HARDEN-R77] historyStorage quota, stale .tmp cleanup & corrupt-cache recovery', () => {
  it('guards isQuotaError against throwing code/name getters while preserving quota matching', () => {
    const throwingCode = {
      get code() {
        throw new Error('getter failed');
      },
    };
    const throwingName = {
      code: 'EIO',
      get name() {
        throw new Error('getter failed');
      },
    };

    assert.equal(isQuotaError(throwingCode), false);
    assert.equal(isQuotaError(throwingName), false);
    assert.equal(isQuotaError({ code: 'ENOSPC' }), true);
    assert.equal(isQuotaError({ code: 'EDQUOT' }), true);
    assert.equal(isQuotaError({ name: 'QuotaExceededError' }), true);
    assert.equal(isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), true);
  });

  it('reclaims stale orphaned .tmp files, preserves fresh .tmp files, and ignores .json symlinks in pruneCacheDirIfNeeded', () => {
    const dir = createTempDir('bfbs-r77-prune-');
    const targetFile = path.join(dir, 'target.txt');
    const symlinkJson = path.join(dir, 'link.json');
    const staleTmp = path.join(dir, 'cache.123.tmp');
    const freshTmp = path.join(dir, 'active.456.tmp');
    const protectedFile = path.join(dir, 'aggregated-stats-v2.json');
    const regularJson = path.join(dir, 'entry.json');

    fs.writeFileSync(targetFile, 'payload', 'utf-8');
    fs.symlinkSync(targetFile, symlinkJson);
    fs.writeFileSync(staleTmp, 'partial', 'utf-8');
    fs.writeFileSync(freshTmp, 'writing', 'utf-8');
    fs.writeFileSync(protectedFile, '{}', 'utf-8');
    fs.writeFileSync(regularJson, '{}', 'utf-8');

    const nowSec = Math.floor(Date.now() / 1000);
    fs.utimesSync(staleTmp, nowSec - 180, nowSec - 180);
    fs.utimesSync(freshTmp, nowSec, nowSec);
    fs.utimesSync(regularJson, nowSec - 30, nowSec - 30);

    const removed = pruneCacheDirIfNeeded(dir, 1);
    assert.equal(removed, 1);
    assert.equal(fs.existsSync(staleTmp), false);
    assert.equal(fs.existsSync(freshTmp), true);
    assert.equal(fs.existsSync(symlinkJson), true);
    assert.equal(fs.existsSync(protectedFile), true);
    assert.equal(fs.existsSync(regularJson), true);
  });

  it('unlinks corrupt, empty, BOM-corrupt, and invalid-calendar-date disk cache files in getHistoricalCounts', async () => {
    const cacheFile = path.join(process.cwd(), 'data', 'history', 'CB1101_20260201_20260203.json');
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    const hadPrev = fs.existsSync(cacheFile);
    const prev = hadPrev ? fs.readFileSync(cacheFile, 'utf-8') : null;

    globalThis.fetch = (async () => new Response('offline', { status: 503 })) as typeof fetch;

    const corruptContents = [
      '',
      '\uFEFF{"data": {}}',
      '{truncated json',
      JSON.stringify({
        data: {
          'CB1101_2026-02-30': { featureID: 'CB1101', count_date: '2026-02-30', count: 100 },
        },
      }),
    ];

    try {
      for (const content of corruptContents) {
        fs.writeFileSync(cacheFile, content, 'utf-8');
        const res = await getHistoricalCounts('CB1101', '20260201', '20260203');
        assert.equal(res.source, 'synthetic');
        assert.equal(fs.existsSync(cacheFile), false, 'Corrupt cache file must be unlinked');
      }
    } finally {
      if (hadPrev && prev !== null) {
        fs.writeFileSync(cacheFile, prev, 'utf-8');
      } else if (fs.existsSync(cacheFile)) {
        fs.unlinkSync(cacheFile);
      }
    }
  });

  it('keeps valid disk cache in getHistoricalCounts even if file is concurrently unlinked before statSync', async () => {
    const cacheFile = path.join(process.cwd(), 'data', 'history', 'CB1101_20260301_20260302.json');
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    const hadPrev = fs.existsSync(cacheFile);
    const prev = hadPrev ? fs.readFileSync(cacheFile, 'utf-8') : null;
    let statThrowsTriggered = 0;

    try {
      const validPayload = {
        fetchedAt: '2026-03-02T10:00:00.000Z',
        data: {
          'CB1101_2026-03-01': { featureID: 'CB1101', count_date: '2026-03-01', count: 1234 },
        },
      };
      fs.writeFileSync(cacheFile, JSON.stringify(validPayload), 'utf-8');

      mutableFs.statSync = ((target: fs.PathLike, options?: fs.StatSyncOptions) => {
        if (path.resolve(String(target)) === path.resolve(cacheFile)) {
          statThrowsTriggered += 1;
          const err = new Error('ENOENT: concurrent unlink') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        }
        return originalStatSync(target, options as any);
      }) as typeof fs.statSync;

      const res = await getHistoricalCounts('CB1101', '20260301', '20260302');
      assert.equal(res.source, 'disk');
      assert.equal(res.fetchedAt, '2026-03-02T10:00:00.000Z');
      assert.equal(res.data['CB1101_2026-03-01'].count, 1234);
      // With lazy stat resolution, statSync should not even be invoked when fetchedAt is valid.
      assert.equal(statThrowsTriggered, 0);
    } finally {
      mutableFs.statSync = originalStatSync;
      if (hadPrev && prev !== null) {
        fs.writeFileSync(cacheFile, prev, 'utf-8');
      } else if (fs.existsSync(cacheFile)) {
        fs.unlinkSync(cacheFile);
      }
    }
  });

  it('rejects aggregated disk cache with impossible calendar day for current month and recovers', async () => {
    const aggFile = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
    fs.mkdirSync(path.dirname(aggFile), { recursive: true });
    const hadPrev = fs.existsSync(aggFile);
    const prev = hadPrev ? fs.readFileSync(aggFile, 'utf-8') : null;
    const RealDate = Date;

    class FixedFebDate extends RealDate {
      constructor(...args: any[]) {
        if (args.length === 0) {
          super('2026-02-15T12:00:00.000Z');
        } else {
          // @ts-expect-error Forwarding constructor args for test clock pinning
          super(...args);
        }
      }
      static now() {
        return RealDate.parse('2026-02-15T12:00:00.000Z');
      }
    }

    try {
      globalThis.Date = FixedFebDate as unknown as DateConstructor;
      resetAggregatedStatsCacheForTesting();
      const baseline = computeReconciledStats(null);
      const impossibleDay = { ...baseline, currentDay: 30 }; // Feb 2026 has 28 days
      fs.writeFileSync(aggFile, JSON.stringify(impossibleDay), 'utf-8');

      const loaded = await getAggregatedStats(null);
      assert.equal(loaded.source, 'reconciled');
      assert.equal(loaded.currentDay, 15);
    } finally {
      globalThis.Date = RealDate;
      resetAggregatedStatsCacheForTesting();
      if (hadPrev && prev !== null) {
        fs.writeFileSync(aggFile, prev, 'utf-8');
      } else if (fs.existsSync(aggFile)) {
        fs.unlinkSync(aggFile);
      }
    }
  });

  it('keeps valid aggregated disk cache when statSync throws ENOENT concurrently', async () => {
    const aggFile = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
    fs.mkdirSync(path.dirname(aggFile), { recursive: true });
    const hadPrev = fs.existsSync(aggFile);
    const prev = hadPrev ? fs.readFileSync(aggFile, 'utf-8') : null;

    globalThis.fetch = (async () => new Response('{}', { status: 503 })) as typeof fetch;

    try {
      resetAggregatedStatsCacheForTesting();
      const baseline = computeReconciledStats(null);
      fs.writeFileSync(aggFile, JSON.stringify(baseline), 'utf-8');

      mutableFs.statSync = ((target: fs.PathLike, options?: fs.StatSyncOptions) => {
        if (path.resolve(String(target)) === path.resolve(aggFile)) {
          const err = new Error('ENOENT: concurrent unlink') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        }
        return originalStatSync(target, options as any);
      }) as typeof fs.statSync;

      const loaded = await getAggregatedStats(null);
      assert.equal(loaded.source, 'disk');
      assert.equal(loaded.fetchedAt, baseline.fetchedAt);

      // Also verify fallback when both fetchedAt and lastRefreshedAt are missing and statSync throws ENOENT
      resetAggregatedStatsCacheForTesting();
      const { fetchedAt: _f, lastRefreshedAt: _l, ...withoutTimestamps } = baseline;
      fs.writeFileSync(aggFile, JSON.stringify(withoutTimestamps), 'utf-8');
      const loadedNoTs = await getAggregatedStats(null);
      assert.equal(loadedNoTs.source, 'disk');
      assert.ok(Number.isFinite(Date.parse(loadedNoTs.fetchedAt)));
    } finally {
      mutableFs.statSync = originalStatSync;
      resetAggregatedStatsCacheForTesting();
      if (hadPrev && prev !== null) {
        fs.writeFileSync(aggFile, prev, 'utf-8');
      } else if (fs.existsSync(aggFile)) {
        fs.unlinkSync(aggFile);
      }
    }
  });
});

describe('[BFBS-HARDEN-R77] weatherEngine concurrent SWR revalidation token isolation', () => {
  it('prevents a superseded revalidation finally block from clearing a newer in-flight revalidation', async () => {
    let clock = 1_750_000_000_000;
    const ttlMs = 10 * 60_000;
    let callCount = 0;

    let resolveSeq2!: (res: Response) => void;
    let resolveSeq4!: (res: Response) => void;

    const makeWeatherRes = (temp: number) =>
      new Response(
        JSON.stringify({
          current: {
            time: '2026-06-15T12:00',
            temperature_2m: temp,
            weather_code: 1,
            is_day: 1,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const mockFetch = (async () => {
      callCount += 1;
      if (callCount === 1) return makeWeatherRes(15); // seq 1: initial seed
      if (callCount === 2) {
        return await new Promise<Response>((resolve) => {
          resolveSeq2 = resolve; // seq 2: stale background SWR (hangs)
        });
      }
      if (callCount === 3) return makeWeatherRes(22); // seq 3: forceRefresh supersedes seq 2
      if (callCount === 4) {
        return await new Promise<Response>((resolve) => {
          resolveSeq4 = resolve; // seq 4: new background SWR after seq 3 expires
        });
      }
      return makeWeatherRes(99); // seq 5: must NEVER happen while seq 4 is active
    }) as typeof fetch;

    const opts = { fetchFn: mockFetch, nowFn: () => clock };

    // 1. Cold seed -> 15°C
    const r1 = await getBrusselsWeather(opts);
    assert.equal(r1.source, 'live');
    assert.equal(r1.temperature, 15);
    assert.equal(callCount, 1);

    // 2. Expire cache -> triggers seq 2 background revalidation
    clock += ttlMs + 1000;
    const stale1 = await getBrusselsWeather(opts);
    assert.equal(stale1.source, 'stale-cache');
    assert.equal(callCount, 2);

    // 3. forceRefresh supersedes seq 2 -> commits 22°C and clears inFlightRevalidation
    const forced = await getBrusselsWeather({ ...opts, forceRefresh: true });
    assert.equal(forced.source, 'live');
    assert.equal(forced.temperature, 22);
    assert.equal(callCount, 3);

    // 4. Expire cache again -> must start seq 4 (not blocked by hung seq 2)
    clock += ttlMs + 1000;
    const stale2 = await getBrusselsWeather(opts);
    assert.equal(stale2.source, 'stale-cache');
    assert.equal(stale2.temperature, 22);
    assert.equal(callCount, 4);

    // 5. Late seq 2 resolves with stale 10°C -> must NOT overwrite 22°C AND must NOT clear seq 4 token
    resolveSeq2(makeWeatherRes(10));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getCachedWeatherSnapshot()?.temperature, 22);

    // 6. Another stale read while seq 4 is still in flight -> must NOT spawn duplicate seq 5 fetch
    const stale3 = await getBrusselsWeather(opts);
    assert.equal(stale3.source, 'stale-cache');
    assert.equal(callCount, 4, 'seq 2 finally must not clear active seq 4 revalidation');

    // 7. seq 4 completes -> cache updates to 25°C cleanly
    resolveSeq4(makeWeatherRes(25));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getCachedWeatherSnapshot()?.temperature, 25);
  });
});
