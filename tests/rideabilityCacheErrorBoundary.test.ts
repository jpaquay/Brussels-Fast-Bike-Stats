import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  buildDeterministicFallbackWeather,
  computeBestRideWindow,
  computeCyclistGearTips,
  computeRideabilityScore,
  getBrusselsWeather,
  getRideabilityTier,
  getWeatherCacheStatus,
  parseOpenMeteoResponse,
  resetWeatherCache,
  type BrusselsWeatherReport,
  type HourlyForecastPoint,
} from '../src/services/weatherEngine';
import { RideabilityCard } from '../src/components/RideabilityCard';
import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';
import {
  FB_SWR_BIKES_KEY,
  FB_SWR_MAX_FUTURE_SKEW_MS,
  FB_SWR_TTL_MS,
  FB_SWR_WEATHER_KEY,
  isValidBikesCachePayload,
  isValidWeatherCachePayload,
  readSwrCache,
  writeSwrCache,
} from '../src/App';
import { I18nProvider } from '../src/i18n/useI18n';
import { translate } from '../src/i18n/translations';

// ---------------------------------------------------------------------------
// Global storage snapshot / restore helpers
// ---------------------------------------------------------------------------

interface SavedGlobal {
  had: boolean;
  descriptor: PropertyDescriptor | undefined;
}

const savedGlobals = new Map<string, SavedGlobal>();

function setGlobal(key: string, value: unknown): void {
  if (!savedGlobals.has(key)) {
    const had = Object.prototype.hasOwnProperty.call(globalThis, key);
    const descriptor = had ? Object.getOwnPropertyDescriptor(globalThis, key) : undefined;
    savedGlobals.set(key, { had, descriptor });
  }
  Object.defineProperty(globalThis, key, {
    value,
    writable: true,
    configurable: true,
  });
}

function restoreGlobals(): void {
  for (const [key, saved] of savedGlobals.entries()) {
    if (saved.had && saved.descriptor) {
      Object.defineProperty(globalThis, key, saved.descriptor);
    } else {
      delete (globalThis as Record<string, unknown>)[key];
    }
  }
  savedGlobals.clear();
}

function makeMockStorage(opts: {
  initial?: Record<string, string>;
  throwOnGet?: Error;
  throwOnRemove?: Error;
  throwOnSet?: (key: string, value: string, callCount: number) => Error | null;
} = {}) {
  const store = new Map<string, string>(Object.entries(opts.initial ?? {}));
  const removedKeys: string[] = [];
  let setCalls = 0;

  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      if (opts.throwOnGet) throw opts.throwOnGet;
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      removedKeys.push(key);
      if (opts.throwOnRemove) throw opts.throwOnRemove;
      store.delete(key);
    },
    setItem(key: string, value: string) {
      setCalls++;
      const err = opts.throwOnSet?.(key, value, setCalls);
      if (err) throw err;
      store.set(key, value);
    },
  };

  return { storage, store, removedKeys, getSetCalls: () => setCalls };
}

function makeHourly(overrides: Partial<HourlyForecastPoint> = {}): HourlyForecastPoint {
  return {
    time: '2026-07-28T12:00',
    temperature: 19,
    precipitationProbability: 10,
    precipitation: 0,
    windSpeed: 10,
    windGusts: 15,
    weatherCode: 1,
    isDay: true,
    rideabilityScore: 90,
    rideabilityTier: 'Optimal',
    ...overrides,
  };
}

function makeWeather(overrides: Partial<BrusselsWeatherReport> = {}): BrusselsWeatherReport {
  return {
    city: 'Brussels, Belgium',
    temperature: 18,
    apparentTemperature: 18,
    humidity: 55,
    windSpeed: 10,
    windGusts: 16,
    rain: 0,
    precipitation: 0,
    cloudCover: 25,
    weatherCode: 1,
    isDay: true,
    condition: 'Sunny & Clear',
    impactPct: '+24%',
    rideabilityScore: 88,
    rideabilityTier: 'Optimal',
    bestRideWindow: {
      startTime: '2026-07-28T14:00',
      endTime: '2026-07-28T16:00',
      startLabel: '14:00',
      endLabel: '16:00',
      score: 92,
      tier: 'Optimal',
      avgTemperature: 20,
      maxPrecipitationProbability: 5,
      maxWindGusts: 14,
      summary: '14:00–16:00 (Optimal, 92/100)',
    },
    gearTips: ['Optimal Brussels cycling kit'],
    hourly: [makeHourly({ time: '2026-07-28T12:00' }), makeHourly({ time: '2026-07-28T13:00' })],
    updatedAt: '2026-07-28T12:00:00.000Z',
    source: 'live',
    stale: false,
    ...overrides,
  };
}

afterEach(() => {
  restoreGlobals();
  resetWeatherCache();
});

// ---------------------------------------------------------------------------
// 1. Weather & Rideability Score Bounds + DST/Timezone Hardening
// ---------------------------------------------------------------------------

describe('weatherEngine bounds, NaN/Inf, missing fields, and DST/timezone hardening', () => {
  it('handles non-finite scores in getRideabilityTier and missing/extreme inputs in computeRideabilityScore', () => {
    assert.equal(getRideabilityTier(Number.NaN), 'Challenging');
    assert.equal(getRideabilityTier(Number.NEGATIVE_INFINITY), 'Challenging');
    assert.equal(getRideabilityTier(Number.POSITIVE_INFINITY), 'Challenging');

    const missing = computeRideabilityScore(null as unknown as Parameters<typeof computeRideabilityScore>[0]);
    assert.ok(Number.isFinite(missing.score) && missing.score >= 0 && missing.score <= 100);

    const extremes = [
      { temperature: -120, precipitation: 1000, precipitationProbability: 999, windSpeed: 300, windGusts: 500, weatherCode: 99, isDay: false },
      { temperature: 95, precipitation: -50, precipitationProbability: -40, windSpeed: -20, windGusts: -10, weatherCode: 0, isDay: true },
      { temperature: Number.NaN, precipitation: Number.POSITIVE_INFINITY, precipitationProbability: Number.NaN, windSpeed: Number.NEGATIVE_INFINITY, windGusts: Number.NaN, weatherCode: Number.POSITIVE_INFINITY, isDay: 'invalid' as unknown as boolean },
      { temperature: [] as unknown as number, precipitation: [10] as unknown as number, windSpeed: {} as unknown as number, windGusts: Symbol('bad') as unknown as number, weatherCode: true as unknown as number },
    ];

    for (const input of extremes) {
      const result = computeRideabilityScore(input);
      assert.ok(Number.isInteger(result.score), `Expected integer score, got ${result.score}`);
      assert.ok(result.score >= 0 && result.score <= 100, `Score out of [0,100]: ${result.score}`);
      assert.ok(['Optimal', 'Good', 'Breezy/Damp', 'Challenging'].includes(result.tier));
    }
  });

  it('rejects exotic types (arrays, objects, symbols), avoids -0, and treats null is_day as daytime', () => {
    const parsed = parseOpenMeteoResponse({
      current: {
        temperature_2m: -0.01,
        apparent_temperature: [],
        relative_humidity_2m: [99],
        wind_speed_10m: Symbol('wind'),
        wind_gusts_10m: { bad: 1 },
        rain: -0.02,
        precipitation: Number.NaN,
        cloud_cover: 150,
        weather_code: Number.POSITIVE_INFINITY,
        is_day: null,
      },
      hourly: ['not', 'an', 'object'],
    });

    assert.equal(Object.is(parsed.temperature, -0), false);
    assert.equal(parsed.temperature, 0);
    assert.equal(Object.is(parsed.rain, -0), false);
    assert.equal(parsed.rain, 0);
    assert.equal(parsed.humidity, 55); // [99] rejected -> fallback 55
    assert.equal(parsed.windSpeed, 11); // Symbol rejected -> fallback 11
    assert.equal(parsed.cloudCover, 100); // clamped
    assert.equal(parsed.isDay, true); // null defaults to true
    assert.deepEqual(parsed.hourly, []);
    assert.ok(parsed.rideabilityScore >= 0 && parsed.rideabilityScore <= 100);

    // Array current object is safely ignored
    const arrayCurrent = parseOpenMeteoResponse({ current: [1, 2, 3] });
    assert.equal(arrayCurrent.temperature, 18.5);
  });

  it('clamps out-of-range hourly scores, filters sparse null entries, and handles UTC/DST offsets in computeBestRideWindow', () => {
    // Sparse / null entries + out-of-range scores
    const sparse = [
      null,
      undefined,
      makeHourly({ time: '2026-07-28T12:00', rideabilityScore: 200 }),
      makeHourly({ time: '2026-07-28T13:00', rideabilityScore: 0 }),
    ] as unknown as HourlyForecastPoint[];

    const win = computeBestRideWindow(sparse);
    assert.ok(win);
    // Individual scores clamped to 100 and 0 before averaging -> 50 (not 100)
    assert.equal(win.score, 50);
    assert.equal(win.tier, 'Breezy/Damp');

    // All-null array yields null
    assert.equal(computeBestRideWindow([null, undefined] as unknown as HourlyForecastPoint[]), null);

    // Spring-forward DST transition in Europe/Brussels: 2026-03-29T00:00Z (01:00 CET) + 2h = 04:00 CEST
    const springDst = computeBestRideWindow(
      [makeHourly({ time: '2026-03-29T01:00+01:00', rideabilityScore: 85 })],
      '2026-03-29T00:00:00Z',
    );
    assert.ok(springDst);
    assert.equal(springDst.startLabel, '01:00');
    assert.equal(springDst.endLabel, '04:00');
    assert.equal(springDst.endTime, '2026-03-29T04:00');

    // UTC currentTimeIso (12:00Z = 14:00 CEST) excludes 13:00 CEST slot (already in the past)
    const tzFiltered = computeBestRideWindow(
      [
        makeHourly({ time: '2026-07-15T13:00', rideabilityScore: 99 }),
        makeHourly({ time: '2026-07-15T14:00', rideabilityScore: 70 }),
        makeHourly({ time: '2026-07-15T15:00', rideabilityScore: 70 }),
      ],
      '2026-07-15T12:00:00Z',
    );
    assert.ok(tzFiltered);
    assert.equal(tzFiltered.startLabel, '14:00');
    assert.equal(tzFiltered.endLabel, '16:00');

    // Fall-back DST transition: 2026-10-25T00:00Z (02:00 CEST) + 1h = 02:00 CET (repeats hour)
    const fallDst = computeBestRideWindow(
      [makeHourly({ time: '2026-10-25T00:00:00Z', rideabilityScore: 80 })],
      '2026-10-25T00:00:00Z',
    );
    assert.ok(fallDst);
    assert.equal(fallDst.startLabel, '02:00');
    assert.equal(fallDst.endLabel, '03:00');
  });

  it('guards computeCyclistGearTips and non-finite clock timestamps without throwing', async () => {
    const tips = computeCyclistGearTips(
      {
        temperature: Number.NaN,
        apparentTemperature: Number.POSITIVE_INFINITY,
        rain: -1,
        precipitation: Number.NaN,
        windSpeed: Number.NEGATIVE_INFINITY,
        windGusts: Number.NaN,
        cloudCover: Number.NaN,
        weatherCode: Number.NaN,
        isDay: true,
      },
      [null, makeHourly({ precipitationProbability: 80, windGusts: 45 })] as unknown as HourlyForecastPoint[],
    );
    assert.ok(tips.length >= 2);
    assert.ok(tips.every((tip) => !tip.includes('NaN') && !tip.includes('Infinity')));

    const fb = buildDeterministicFallbackWeather(Number.NaN);
    assert.equal(fb.source, 'fallback');
    assert.equal(Number.isNaN(Date.parse(fb.updatedAt)), false);

    const status = getWeatherCacheStatus(Number.POSITIVE_INFINITY);
    assert.equal(status.warm, false);

    const fetched = await getBrusselsWeather({
      nowFn: () => Number.NaN,
      fetchFn: (async () => {
        throw new Error('offline');
      }) as typeof fetch,
    });
    assert.equal(fetched.source, 'fallback');
    assert.equal(Number.isNaN(Date.parse(fetched.updatedAt)), false);
  });
});

// ---------------------------------------------------------------------------
// 2. RideabilityCard NaN/Infinity & Malformed Data Rendering
// ---------------------------------------------------------------------------

describe('RideabilityCard non-finite & malformed metric hardening', () => {
  it('renders finite SVG gauge geometry and omits NaN/Infinity text for corrupted weather reports', () => {
    const corrupt = makeWeather({
      rideabilityScore: Number.NaN,
      temperature: Number.POSITIVE_INFINITY,
      windSpeed: Number.NaN,
      windGusts: Number.NEGATIVE_INFINITY,
      humidity: Number.NaN,
      gearTips: [null, '', '   ', 'Pack a rain shell.'] as unknown as string[],
      bestRideWindow: {
        startTime: 123 as unknown as string,
        endTime: '2026-07-28T16:00',
        startLabel: '14:00',
        endLabel: '16:00',
        score: Number.NaN,
        tier: 'Challenging',
        avgTemperature: Number.POSITIVE_INFINITY,
        maxPrecipitationProbability: Number.NaN,
        maxWindGusts: Number.NEGATIVE_INFINITY,
        summary: 'corrupt',
      },
      hourly: [
        makeHourly({ time: '', precipitationProbability: Number.NaN, windGusts: Number.NaN }),
        makeHourly({ time: '', precipitationProbability: Number.POSITIVE_INFINITY, windGusts: Number.POSITIVE_INFINITY }),
      ],
      updatedAt: '2026-03-29T01:00:00.000Z',
    });

    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(RideabilityCard, {
          weather: corrupt,
          isLoading: false,
          onRefresh: () => {},
          isDark: true,
        }),
      ),
    );

    assert.doesNotMatch(html, /\bNaN\b/);
    assert.doesNotMatch(html, /\bInfinity\b/);
    assert.match(html, /aria-label="Rideability: 0\/100/);
    assert.match(html, /Brussels — —°C/);
    assert.match(html, /<strong>0 km\/h<\/strong>/);
    assert.match(html, /<strong>0%<\/strong>/);
    assert.match(html, />0\/100<\/span>/);
    assert.equal((html.match(/<li\b/g) ?? []).length, 1);
  });
});

// ---------------------------------------------------------------------------
// 3. Local-Storage Cache Corruption & Quota Error Recovery
// ---------------------------------------------------------------------------

describe('App SWR localStorage corruption recovery and quota handling', () => {
  it('purges malformed JSON, expired, negative/future-skewed savedAt, and validator-rejected entries', () => {
    const now = Date.now();
    const cases: Array<{ name: string; raw: string; validator?: typeof isValidWeatherCachePayload }> = [
      { name: 'malformed JSON', raw: '{corrupt-json' },
      { name: 'array envelope', raw: JSON.stringify([1, 2, 3]) },
      { name: 'negative savedAt', raw: JSON.stringify({ savedAt: -100, payload: { temperature: 18, rideabilityScore: 80 } }) },
      {
        name: 'future-skewed savedAt (>5m)',
        raw: JSON.stringify({
          savedAt: now + FB_SWR_MAX_FUTURE_SKEW_MS + 60_000,
          payload: { temperature: 18, rideabilityScore: 80 },
        }),
      },
      {
        name: 'expired (>6h)',
        raw: JSON.stringify({
          savedAt: now - FB_SWR_TTL_MS - 1_000,
          payload: { temperature: 18, rideabilityScore: 80 },
        }),
      },
      {
        name: 'validator-rejected weather payload',
        raw: JSON.stringify({ savedAt: now, payload: { temperature: 'hot', rideabilityScore: null } }),
        validator: isValidWeatherCachePayload,
      },
    ];

    for (const tc of cases) {
      const mock = makeMockStorage({ initial: { [FB_SWR_WEATHER_KEY]: tc.raw } });
      setGlobal('window', { localStorage: mock.storage });
      const res = readSwrCache(FB_SWR_WEATHER_KEY, tc.validator);
      assert.equal(res, null, `Expected null for ${tc.name}`);
      assert.ok(mock.removedKeys.includes(FB_SWR_WEATHER_KEY), `Expected corrupt key evicted for ${tc.name}`);
      assert.equal(mock.store.has(FB_SWR_WEATHER_KEY), false, `Expected key deleted for ${tc.name}`);
    }

    // Valid weather & bike payloads pass validators
    const validMock = makeMockStorage({
      initial: {
        [FB_SWR_WEATHER_KEY]: JSON.stringify({
          savedAt: now,
          payload: { temperature: 17.5, rideabilityScore: 84 },
        }),
        [FB_SWR_BIKES_KEY]: JSON.stringify({
          savedAt: now,
          payload: { data: { CB1101: { day_cnt: 42 } }, observedAt: '2026-07-28T12:00:00Z' },
        }),
      },
    });
    setGlobal('window', { localStorage: validMock.storage });
    assert.deepEqual(readSwrCache(FB_SWR_WEATHER_KEY, isValidWeatherCachePayload), {
      temperature: 17.5,
      rideabilityScore: 84,
    });
    assert.deepEqual(readSwrCache(FB_SWR_BIKES_KEY, isValidBikesCachePayload), {
      data: { CB1101: { day_cnt: 42 } },
      observedAt: '2026-07-28T12:00:00Z',
    });
    assert.equal(validMock.removedKeys.length, 0);
  });

  it('recovers without throwing when getItem/removeItem fail', () => {
    const mock = makeMockStorage({
      throwOnGet: new Error('SecurityError'),
      throwOnRemove: new Error('SecurityError'),
    });
    setGlobal('window', { localStorage: mock.storage });
    assert.equal(readSwrCache(FB_SWR_WEATHER_KEY), null);
  });

  it('evicts stale fb_swr_* keys and retries once on QuotaExceededError', () => {
    const mock = makeMockStorage({
      initial: {
        [FB_SWR_BIKES_KEY]: '{"stale":true}',
        fb_swr_legacy_v0: '{"old":true}',
        unrelated_user_key: 'keep-me',
      },
      throwOnSet: (_k, _v, callCount) => {
        if (callCount === 1) {
          const err = new Error('Storage quota exceeded');
          err.name = 'QuotaExceededError';
          return err;
        }
        return null;
      },
    });
    setGlobal('window', { localStorage: mock.storage });

    const ok = writeSwrCache(FB_SWR_WEATHER_KEY, { temperature: 19, rideabilityScore: 90 });
    assert.equal(ok, true);
    assert.equal(mock.getSetCalls(), 2);
    assert.equal(mock.store.has(FB_SWR_BIKES_KEY), false);
    assert.equal(mock.store.has('fb_swr_legacy_v0'), false);
    assert.equal(mock.store.get('unrelated_user_key'), 'keep-me');
    assert.ok(mock.store.has(FB_SWR_WEATHER_KEY));

    // Legacy Firefox NS_ERROR_DOM_QUOTA_REACHED / code 22 unrecoverable returns false cleanly
    const fullMock = makeMockStorage({
      throwOnSet: () => Object.assign(new Error('quota'), { name: 'NS_ERROR_DOM_QUOTA_REACHED', code: 1014 }),
    });
    setGlobal('window', { localStorage: fullMock.storage });
    assert.equal(writeSwrCache(FB_SWR_WEATHER_KEY, { temperature: 19, rideabilityScore: 90 }), false);
    assert.equal(fullMock.getSetCalls(), 2);

    // Circular payload fails safely without calling setItem
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const cleanMock = makeMockStorage();
    setGlobal('window', { localStorage: cleanMock.storage });
    assert.equal(writeSwrCache(FB_SWR_WEATHER_KEY, circular), false);
    assert.equal(cleanMock.getSetCalls(), 0);
  });
});

// ---------------------------------------------------------------------------
// 4. Responsive ErrorBoundary Fallback & Accessibility
// ---------------------------------------------------------------------------

describe('ErrorBoundary & ErrorBoundaryFallback responsive a11y', () => {
  it('passes children through when healthy and transitions to error state on getDerivedStateFromError', () => {
    const healthyHtml = renderToStaticMarkup(
      React.createElement(ErrorBoundary, null, React.createElement('p', null, 'Healthy view')),
    );
    assert.equal(healthyHtml, '<p>Healthy view</p>');

    assert.deepEqual(ErrorBoundary.getDerivedStateFromError(), { hasError: true });

    let captured: Error | null = null;
    const instance = new ErrorBoundary({
      children: React.createElement('p', null, 'ok'),
      onError: (err) => {
        captured = err;
      },
      fallbackTitle: 'Tab failed',
      fallbackDescription: 'Safe fallback description',
      retryLabel: 'Retry now',
      reloadLabel: 'Reload now',
      headingId: 'custom-eb-heading',
    });
    const boom = new Error('SENSITIVE_INTERNAL_STACK_SECRET');
    instance.componentDidCatch(boom, { componentStack: '\n    at SecretComponent' });
    assert.equal(captured, boom);

    // Force error state to verify rendered fallback never leaks error details
    instance.state = { hasError: true };
    const fallbackHtml = renderToStaticMarkup(instance.render() as React.ReactElement);
    assert.match(fallbackHtml, /role="alert"/);
    assert.match(fallbackHtml, /aria-live="assertive"/);
    assert.match(fallbackHtml, /aria-labelledby="custom-eb-heading"/);
    assert.match(fallbackHtml, /id="custom-eb-heading"/);
    assert.doesNotMatch(fallbackHtml, /SENSITIVE_INTERNAL_STACK_SECRET/);
    assert.doesNotMatch(fallbackHtml, /SecretComponent/);
  });

  it('renders responsive layout, 44px touch targets, focus rings, dark/light themes, and EN/FR/NL copy', () => {
    for (const lang of ['en', 'fr', 'nl'] as const) {
      const html = renderToStaticMarkup(
        React.createElement(ErrorBoundaryFallback, {
          title: translate(lang, 'errorBoundaryTitle'),
          description: translate(lang, 'errorBoundaryDescription'),
          retryLabel: translate(lang, 'errorBoundaryRetry'),
          reloadLabel: translate(lang, 'errorBoundaryReload'),
          isDark: lang === 'fr',
          headingLevel: lang === 'nl' ? 'h1' : 'h2',
          onRetry: () => {},
        }),
      );

      assert.match(html, /role="alert"/);
      assert.match(html, /max-w-xl/);
      assert.match(html, /flex-col sm:flex-row/);
      assert.match(html, /break-words/);
      assert.match(html, /min-h-\[44px\]/);
      assert.match(html, /focus-visible:ring-2/);
      assert.match(html, lang === 'nl' ? /<h1\b/ : /<h2\b/);

      // All buttons are native type="button"
      const buttons = html.match(/<button\b[^>]*>/g) ?? [];
      assert.equal(buttons.length, 2);
      for (const btn of buttons) {
        assert.match(btn, /type="button"/);
      }

      // All decorative icons are hidden from assistive tech
      const svgs = html.match(/<svg\b[^>]*>/g) ?? [];
      assert.ok(svgs.length >= 3);
      for (const svg of svgs) {
        assert.match(svg, /aria-hidden="true"/);
      }
    }
  });
});
