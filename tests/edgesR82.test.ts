import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SKIP_STANDALONE_START = '1';

import {
  FB_SWR_BIKES_KEY,
  FB_SWR_WEATHER_KEY,
  isValidBikesCachePayload,
  isValidWeatherCachePayload,
  readSwrCache,
  writeSwrCache,
} from '../src/App.tsx';
import { fetchWithRetry, isAbortError } from '../src/services/fetchWithRetry.ts';
import { pruneCacheDirIfNeeded } from '../src/services/historyStorage.ts';
import {
  computeBestRideWindow,
  type HourlyForecastPoint,
} from '../src/services/weatherEngine.ts';

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalFetch = globalThis.fetch;

function restoreGlobals(): void {
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', originalWindowDescriptor);
  } else {
    delete (globalThis as { window?: unknown }).window;
  }
  globalThis.fetch = originalFetch;
}

function makeMockStorage(opts?: {
  initial?: Record<string, string>;
  throwOnSet?: (key: string, value: string, callCount: number) => unknown;
}) {
  const store = new Map<string, string>(Object.entries(opts?.initial ?? {}));
  let setCalls = 0;
  let getCalls = 0;
  const removedKeys: string[] = [];

  const storage = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      getCalls += 1;
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      setCalls += 1;
      const err = opts?.throwOnSet?.(key, value, setCalls);
      if (err) throw err;
      store.set(key, value);
    },
    removeItem(key: string) {
      removedKeys.push(key);
      store.delete(key);
    },
  };

  return {
    storage,
    store,
    removedKeys,
    getSetCalls: () => setCalls,
    getGetCalls: () => getCalls,
  };
}

function setMockWindow(storage: ReturnType<typeof makeMockStorage>['storage']): void {
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: storage },
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  restoreGlobals();
});

describe('[BFBS-HARDEN-R82] App.tsx SWR quota, key-guard, hydration & overlay resilience', () => {
  it('writeSwrCache catches hostile throwing name/code getters on storage errors without crashing', () => {
    const hostileError = {};
    Object.defineProperty(hostileError, 'name', {
      get() {
        throw new Error('name getter boom');
      },
    });
    Object.defineProperty(hostileError, 'code', {
      get() {
        throw new Error('code getter boom');
      },
    });

    const mock = makeMockStorage({
      throwOnSet: () => hostileError,
    });
    setMockWindow(mock.storage);

    assert.equal(writeSwrCache(FB_SWR_WEATHER_KEY, { temperature: 16, rideabilityScore: 78 }), false);
    assert.equal(mock.getSetCalls(), 1);
  });

  it('readSwrCache and writeSwrCache reject empty, whitespace, and non-string keys without touching storage', () => {
    const mock = makeMockStorage();
    setMockWindow(mock.storage);

    for (const badKey of ['', '   ', null, undefined, 42] as unknown[]) {
      assert.equal(readSwrCache(badKey as string), null);
      assert.equal(writeSwrCache(badKey as string, { temperature: 18, rideabilityScore: 80 }), false);
    }
    assert.equal(mock.getGetCalls(), 0);
    assert.equal(mock.getSetCalls(), 0);
  });

  it('isValidWeatherCachePayload rejects malformed optional fields while keeping minimal payloads valid', () => {
    assert.equal(isValidWeatherCachePayload({ temperature: 18, rideabilityScore: 82 }), true);
    assert.equal(
      isValidWeatherCachePayload({
        temperature: 18,
        rideabilityScore: 82,
        hourly: [],
        gearTips: ['Light jacket'],
        condition: 'Partly Cloudy',
        windSpeed: 12,
      }),
      true,
    );
    assert.equal(
      isValidWeatherCachePayload({ temperature: 18, rideabilityScore: 82, hourly: 'bad' }),
      false,
    );
    assert.equal(
      isValidWeatherCachePayload({ temperature: 18, rideabilityScore: 82, gearTips: { a: 1 } }),
      false,
    );
    assert.equal(
      isValidWeatherCachePayload({ temperature: 18, rideabilityScore: 82, condition: 123 }),
      false,
    );
    assert.equal(
      isValidWeatherCachePayload({ temperature: 18, rideabilityScore: 82, windSpeed: Number.NaN }),
      false,
    );
    assert.equal(
      isValidWeatherCachePayload({ temperature: 18, rideabilityScore: 82, windSpeed: Number.POSITIVE_INFINITY }),
      false,
    );
  });

  it('isValidBikesCachePayload rejects empty data maps and non-string observedAt values', () => {
    assert.equal(isValidBikesCachePayload({ data: {} }), false);
    assert.equal(isValidBikesCachePayload({ data: {}, observedAt: '2026-08-01T10:00:00Z' }), false);
    assert.equal(
      isValidBikesCachePayload({ data: { CB1101: { day_cnt: 50 } }, observedAt: 12345 }),
      false,
    );
    assert.equal(
      isValidBikesCachePayload({ data: { CB1101: { day_cnt: 50 } }, observedAt: { bad: true } }),
      false,
    );
    assert.equal(
      isValidBikesCachePayload({ data: { CB1101: { day_cnt: 50 } }, observedAt: null }),
      true,
    );
    assert.equal(
      isValidBikesCachePayload({ data: { CB1101: { day_cnt: 50 } }, observedAt: '2026-08-01T10:00:00Z' }),
      true,
    );
  });

  it('readSwrCache evicts persisted empty bikes payload and malformed weather payload', () => {
    const now = Date.now();
    const mock = makeMockStorage({
      initial: {
        [FB_SWR_BIKES_KEY]: JSON.stringify({ savedAt: now, payload: { data: {}, observedAt: null } }),
        [FB_SWR_WEATHER_KEY]: JSON.stringify({
          savedAt: now,
          payload: { temperature: 18, rideabilityScore: 80, hourly: 'corrupt' },
        }),
      },
    });
    setMockWindow(mock.storage);

    assert.equal(readSwrCache(FB_SWR_BIKES_KEY, isValidBikesCachePayload), null);
    assert.equal(readSwrCache(FB_SWR_WEATHER_KEY, isValidWeatherCachePayload), null);
    assert.equal(mock.store.has(FB_SWR_BIKES_KEY), false);
    assert.equal(mock.store.has(FB_SWR_WEATHER_KEY), false);
  });

  it('writeSwrCache evicts fb_swr_* keys on QuotaExceededError without touching unrelated keys', () => {
    const mock = makeMockStorage({
      initial: {
        [FB_SWR_BIKES_KEY]: '{"old":true}',
        fb_swr_temp_v0: '{"old":true}',
        app_user_pref: 'keep',
      },
      throwOnSet: (_k, _v, callCount) => {
        if (callCount === 1) {
          return Object.assign(new Error('quota exceeded'), { name: 'QuotaExceededError' });
        }
        return null;
      },
    });
    setMockWindow(mock.storage);

    assert.equal(writeSwrCache(FB_SWR_WEATHER_KEY, { temperature: 19, rideabilityScore: 88 }), true);
    assert.equal(mock.getSetCalls(), 2);
    assert.equal(mock.store.has(FB_SWR_BIKES_KEY), false);
    assert.equal(mock.store.has('fb_swr_temp_v0'), false);
    assert.equal(mock.store.get('app_user_pref'), 'keep');
  });

  it('isolates lazy overlays with ErrorBoundary and hardens abort/hydration/own-key paths in App.tsx', () => {
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src', 'App.tsx'), 'utf8');

    assert.match(
      appSrc,
      /headingId="gracq-error-boundary-heading"[\s\S]*?<Suspense fallback=\{null\}>[\s\S]*?<GracqChatDrawer/,
    );
    assert.match(
      appSrc,
      /headingId="share-error-boundary-heading"[\s\S]*?<Suspense fallback=\{null\}>[\s\S]*?<ShareSnapshotModal/,
    );
    assert.match(
      appSrc,
      /headingId="counter-details-error-boundary-heading"[\s\S]*?<Suspense fallback=\{null\}>[\s\S]*?<CounterDetails/,
    );

    assert.match(appSrc, /liveCount=\{getOwnBikeEntry\(bikeData, selectedCounterId\) \?\? undefined\}/);
    assert.doesNotMatch(appSrc, /liveCount=\{bikeData\?\.\[selectedCounterId\]\}/);
    assert.match(appSrc, /typeof navigator !== 'undefined' && navigator\.onLine === false/);
    assert.match(appSrc, /try \{\s*dlg\.showModal\(\);\s*\} catch \{\s*dlg\.setAttribute\('open', ''\);\s*\}/);
    assert.match(appSrc, /if \(controller\.signal\.aborted \|\| !res\.ok\) \{\s*cancelResponseBody\(res\);\s*\}/);
    assert.match(
      appSrc,
      /if \(cancelled \|\| devicesController\.signal\.aborted\) \{\s*cancelResponseBody\(res\);\s*return;\s*\}/,
    );
    assert.match(
      appSrc,
      /if \(isPlainObject\(data\?\.data\) && Object\.keys\(data\.data\)\.length > 0\)/,
    );
  });
});

describe('[BFBS-HARDEN-R82] fetchWithRetry hostile signal.aborted getter resilience', () => {
  it('survives throwing aborted getters during pre-check, fetch, and backoff without crashing', async () => {
    let fetchCalls = 0;
    const hostileSignal = {
      get aborted() {
        throw new Error('aborted getter exploded');
      },
      get reason() {
        throw new Error('reason getter exploded');
      },
      addEventListener() {},
      removeEventListener() {},
    } as unknown as AbortSignal;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return { ok: false, status: 503 } as unknown as Response;
      }
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    const res = await fetchWithRetry(
      '/api/example',
      { signal: hostileSignal },
      { retries: 1, retryDelayMs: 5, timeoutMs: 250 },
    );

    assert.equal(res.status, 200);
    assert.equal(fetchCalls, 2);
  });

  it('survives throwing addEventListener and aborted getter during backoff sleep', async () => {
    let fetchCalls = 0;
    const flakyBackoffSignal = {
      get aborted() {
        throw new Error('aborted getter exploded');
      },
      get reason() {
        throw new Error('reason getter exploded');
      },
      addEventListener() {
        throw new Error('backoff addEventListener exploded');
      },
      removeEventListener() {},
    } as unknown as AbortSignal;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return { ok: false, status: 503 } as unknown as Response;
      }
      return new Response('recovered', { status: 200 });
    }) as typeof fetch;

    const res = await fetchWithRetry(
      '/api/example',
      { signal: flakyBackoffSignal },
      { retries: 1, retryDelayMs: 5 },
    );
    assert.equal(res.status, 200);
    assert.equal(fetchCalls, 2);
  });

  it('still rejects immediately with AbortError when a normal signal aborts mid-backoff', async () => {
    const controller = new AbortController();
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      queueMicrotask(() => controller.abort('stop'));
      return { ok: false, status: 503 } as unknown as Response;
    }) as typeof fetch;

    await assert.rejects(
      () => fetchWithRetry('/api/example', { signal: controller.signal }, { retries: 3, retryDelayMs: 5000 }),
      (err: unknown) => isAbortError(err),
    );
    assert.equal(calls, 1);
  });
});

describe('[BFBS-HARDEN-R82] historyStorage protectedFiles fallback & snapshot lstat guard', () => {
  it('falls back to default protected files when pruneCacheDirIfNeeded receives null or non-Set', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfbs-r82-prune-'));
    try {
      const protectedPath = path.join(tempDir, 'aggregated-stats-v2.json');
      const oldJsonPath = path.join(tempDir, 'CB1101_20260101_20260102.json');
      const staleTmpPath = path.join(tempDir, 'orphan.json.1.tmp');

      fs.writeFileSync(protectedPath, '{}', 'utf8');
      fs.writeFileSync(oldJsonPath, '{}', 'utf8');
      fs.writeFileSync(staleTmpPath, '{}', 'utf8');

      const oldTime = new Date(Date.now() - 120_000);
      fs.utimesSync(protectedPath, oldTime, oldTime);
      fs.utimesSync(oldJsonPath, oldTime, oldTime);
      fs.utimesSync(staleTmpPath, oldTime, oldTime);

      const removed = pruneCacheDirIfNeeded(tempDir, 0, null as unknown as ReadonlySet<string>);
      assert.equal(removed, 2);
      assert.equal(fs.existsSync(protectedPath), true);
      assert.equal(fs.existsSync(oldJsonPath), false);
      assert.equal(fs.existsSync(staleTmpPath), false);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('guards SNAPSHOT_DIR reads with fs.lstatSync(snapPath).isFile() before reading JSON', () => {
    const storageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'services', 'historyStorage.ts'),
      'utf8',
    );
    assert.match(
      storageSrc,
      /const snapPath = path\.join\(SNAPSHOT_DIR, file\);\s*if \(!fs\.lstatSync\(snapPath\)\.isFile\(\)\) continue;\s*const snap = JSON\.parse\(fs\.readFileSync\(snapPath, 'utf-8'\)\);/,
    );
  });
});

describe('[BFBS-HARDEN-R82] weatherEngine computeBestRideWindow array-element guard', () => {
  it('returns null when hourly contains only arrays and ignores arrays mixed with valid points', () => {
    const onlyArrays = [[], ['bad']] as unknown as HourlyForecastPoint[];
    assert.equal(computeBestRideWindow(onlyArrays), null);

    const validPoint: HourlyForecastPoint = {
      time: '2026-08-01T14:00',
      temperature: 20,
      precipitationProbability: 5,
      precipitation: 0,
      windSpeed: 10,
      windGusts: 15,
      weatherCode: 1,
      isDay: true,
      rideabilityScore: 92,
      rideabilityTier: 'Optimal',
    };
    const mixed = [[], validPoint] as unknown as HourlyForecastPoint[];
    const windowResult = computeBestRideWindow(mixed);
    assert.ok(windowResult);
    assert.equal(windowResult.startTime, '2026-08-01T14:00');
    assert.equal(windowResult.score, 92);
    assert.equal(windowResult.tier, 'Optimal');
  });
});
