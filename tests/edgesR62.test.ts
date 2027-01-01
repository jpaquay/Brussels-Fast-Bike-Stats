import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  computeStationMomentum,
  calculateEcologicalImpact,
  computeCorridorRollups,
  computeCorridorIntelligence,
  getTopMovers,
  getSeasonalMultiplier,
  classifySurgeStatus,
  neutralizeCsvFormula,
  escapeCsvField,
  formatCorridorReportAsCsv,
  formatCorridorsSummaryAsCsv,
} from '../src/services/corridorIntelligence';

import {
  fetchWithRetry,
  isAbortError,
  isRetryableStatus,
} from '../src/services/fetchWithRetry';

import {
  isLikelyPii,
  sanitizeAnalyticsValue,
  sanitizeAnalyticsParams,
  trackEvent,
  setAnalyticsContext,
  ALLOWED_GA4_EVENTS,
  ALLOWED_GA4_PARAMS,
} from '../src/services/analytics';

import { STATIONS, CORRIDORS } from '../src/data/stations';
import type { StationMetadata, LiveCounterMap } from '../src/types';

describe('[BFBS-HARDEN-R62] Corridor Intelligence Edge & Boundary Tests', () => {
  it('handles seasonal multiplier boundary and non-finite month indices', () => {
    assert.equal(getSeasonalMultiplier(0), 0.72);
    assert.equal(getSeasonalMultiplier(11), 0.76);
    assert.equal(getSeasonalMultiplier(12), 0.72); // Wraps around
    assert.equal(getSeasonalMultiplier(-1), 0.76); // Wraps negative
    assert.equal(getSeasonalMultiplier(Number.NaN), 1);
    assert.equal(getSeasonalMultiplier(Infinity), 1);
  });

  it('classifies surge status across precise boundary percentages and non-finite values', () => {
    assert.equal(classifySurgeStatus(25), 'surge');
    assert.equal(classifySurgeStatus(50), 'surge');
    assert.equal(classifySurgeStatus(24.9), 'elevated');
    assert.equal(classifySurgeStatus(10), 'elevated');
    assert.equal(classifySurgeStatus(9.9), 'normal');
    assert.equal(classifySurgeStatus(0), 'normal');
    assert.equal(classifySurgeStatus(-19.9), 'normal');
    assert.equal(classifySurgeStatus(-20), 'quiet');
    assert.equal(classifySurgeStatus(-50), 'quiet');
    assert.equal(classifySurgeStatus(Number.NaN), 'normal');
    assert.equal(classifySurgeStatus(Infinity), 'normal');
    assert.equal(classifySurgeStatus(-Infinity), 'normal');
  });

  it('computes ecological impact with negative, zero, NaN, and Infinity pass counts', () => {
    const zeroImpact = calculateEcologicalImpact(0);
    assert.equal(zeroImpact.totalPassages, 0);
    assert.equal(zeroImpact.estimatedKmCycled, 0);
    assert.equal(zeroImpact.co2AvoidedKg, 0);
    assert.equal(zeroImpact.carCommutesAvoided, 0);

    const negImpact = calculateEcologicalImpact(-500);
    assert.equal(negImpact.totalPassages, 0);

    const nanImpact = calculateEcologicalImpact(Number.NaN);
    assert.equal(nanImpact.totalPassages, 0);

    const infImpact = calculateEcologicalImpact(Infinity);
    assert.equal(infImpact.totalPassages, 0);

    const validImpact = calculateEcologicalImpact(100);
    assert.equal(validImpact.totalPassages, 100);
    assert.equal(validImpact.estimatedKmCycled, 420);
  });

  it('computes station momentum with malformed readings, prototype keys, and non-object inputs', () => {
    const station = STATIONS[0];
    const momentumNull = computeStationMomentum(station, null);
    assert.equal(momentumNull.stationId, station.id);
    assert.equal(momentumNull.liveDayCount, 0);

    const momentumMalformed = computeStationMomentum(station, {
      day_cnt: -999,
      hour_cnt: Number.NaN,
      cnt_time: '   ',
      __proto__: { injected: true },
      constructor: 'bad',
    } as any);
    assert.equal(momentumMalformed.liveDayCount, 0);
    assert.equal(momentumMalformed.liveHourCount, 0);
    assert.equal(momentumMalformed.observedAt, null);

    const momentumValid = computeStationMomentum(station, {
      day_cnt: 1500,
      hour_cnt: 120,
      cnt_time: '2026-07-01T10:00:00Z',
    });
    assert.equal(momentumValid.liveDayCount, 1500);
    assert.equal(momentumValid.liveHourCount, 120);
    assert.equal(momentumValid.observedAt, '2026-07-01T10:00:00Z');
  });

  it('neutralizes CSV formula injection and escapes RFC-4180 fields securely', () => {
    assert.equal(neutralizeCsvFormula('=SUM(A1:A10)'), "'=SUM(A1:A10)");
    assert.equal(neutralizeCsvFormula('+cmd| /C calc'), "'+cmd| /C calc");
    assert.equal(neutralizeCsvFormula('-1+1'), "'-1+1");
    assert.equal(neutralizeCsvFormula('@sum'), "'@sum");
    assert.equal(neutralizeCsvFormula('\ttab'), "'\ttab");
    assert.equal(neutralizeCsvFormula('\nnewline'), "'\nnewline");
    assert.equal(neutralizeCsvFormula('normal text'), 'normal text');
    assert.equal(neutralizeCsvFormula(null as any), '');

    assert.equal(escapeCsvField('hello, world'), '"hello, world"');
    assert.equal(escapeCsvField('say "hello"'), '"say ""hello"""');
    assert.equal(escapeCsvField(123.45), '123.45');
    assert.equal(escapeCsvField(Number.NaN), '');
    assert.equal(escapeCsvField(true), 'true');
    assert.equal(escapeCsvField(false), 'false');
    assert.equal(escapeCsvField(null), '');
    assert.equal(escapeCsvField(undefined), '');
  });

  it('handles getTopMovers with limits (negative, zero, NaN, exceeding count, non-array)', () => {
    const momentums = STATIONS.slice(0, 3).map((s) => computeStationMomentum(s, { day_cnt: 100, hour_cnt: 10 }));
    assert.equal(getTopMovers(momentums, 0).length, 0);
    assert.equal(getTopMovers(momentums, -5).length, 0);
    assert.equal(getTopMovers(momentums, Number.NaN).length, 3); // NaN falls back to default limit 5, slicing 3 available
    assert.equal(getTopMovers(momentums, 100).length, 3);
    assert.equal(getTopMovers([] as any, 5).length, 0);
    assert.equal(getTopMovers(null as any, 2).length, 0);
  });

  it('computes corridor intelligence and CSV reports with malformed liveData maps', () => {
    const reportNull = computeCorridorIntelligence(null);
    assert.ok(reportNull.generatedAt);
    assert.equal(reportNull.stations.length, STATIONS.length);

    const reportMalformed = computeCorridorIntelligence({
      [STATIONS[0].id]: { day_cnt: 500, hour_cnt: 50 },
      __proto__: { bad: true },
      constructor: 'invalid',
    } as any);
    assert.ok(reportMalformed.corridors.length > 0);

    const csvReport = formatCorridorReportAsCsv(reportMalformed);
    assert.ok(csvReport.includes('station_id'));

    const csvSummary = formatCorridorsSummaryAsCsv(reportMalformed.corridors);
    assert.ok(csvSummary.includes('corridor'));
  });
});

describe('[BFBS-HARDEN-R62] FetchWithRetry Edge & Cancellation Tests', () => {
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

  it('rejects immediately without calling fetch when signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;

    await withMockFetch(
      async () => {
        calls += 1;
        return { ok: true, status: 200 };
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('/api/test', { signal: controller.signal }, { retries: 2, retryDelayMs: 0 }),
          (err: unknown) => isAbortError(err),
        );
      },
    );
    assert.equal(calls, 0);
  });

  it('handles malformed response objects and non-retryable status codes correctly', async () => {
    let calls = 0;
    await withMockFetch(
      async () => {
        calls += 1;
        return null as any;
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('/api/malformed', {}, { retries: 1, retryDelayMs: 0 }),
          TypeError,
        );
      },
    );
    assert.equal(calls, 2); // Initial try + 1 retry because non-object response throws TypeError (retryable)

    let calls400 = 0;
    const res400 = await withMockFetch(
      async () => {
        calls400 += 1;
        return { ok: false, status: 400 };
      },
      () => fetchWithRetry('/api/bad-request', {}, { retries: 2, retryDelayMs: 0 }),
    );
    assert.equal(calls400, 1);
    assert.equal(res400.status, 400);
  });

  it('clamps options (retries, delay, timeout) and cleans up timers / streams', async () => {
    let calls = 0;
    const res = await withMockFetch(
      async () => {
        calls += 1;
        return {
          ok: true,
          status: 200,
          body: {
            cancel: () => {},
          },
        };
      },
      () =>
        fetchWithRetry(
          '/api/options',
          {},
          {
            retries: -5,
            retryDelayMs: Number.NaN,
            maxDelayMs: Infinity,
            timeoutMs: -100,
          },
        ),
    );
    assert.equal(calls, 1);
    assert.equal(res.status, 200);
  });
});

describe('[BFBS-HARDEN-R62] Analytics & PII Redaction Edge Tests', () => {
  it('validates allowed GA4 events and parameters strictly', () => {
    assert.ok(ALLOWED_GA4_EVENTS.includes('tab_switch'));
    assert.ok(ALLOWED_GA4_EVENTS.includes('consent_choice'));
    assert.ok(ALLOWED_GA4_PARAMS.includes('ui_lang'));
    assert.ok(ALLOWED_GA4_PARAMS.includes('consent_state'));
  });

  it('detects PII reliably across emails, encoded emails, JWTs, IPv4, and IPv6', () => {
    assert.equal(isLikelyPii('user@example.com'), true);
    assert.equal(isLikelyPii('JPAQUAY+TEST@SUB.DOMAIN.ORG'), true);
    assert.equal(isLikelyPii('user%40example.com'), true);
    assert.equal(isLikelyPii('user%252540example.com'), true);
    assert.equal(isLikelyPii('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0'), true);
    assert.equal(isLikelyPii('192.168.1.100'), true);
    assert.equal(isLikelyPii('10.0.0.1'), true);
    assert.equal(isLikelyPii('2001:db8:85a3::8a2e:370:7334'), true);
    assert.equal(isLikelyPii('::1'), true);

    assert.equal(isLikelyPii('eu-quarter'), false);
    assert.equal(isLikelyPii('dashboard'), false);
    assert.equal(isLikelyPii('12345'), false);
    assert.equal(isLikelyPii(''), false);
    assert.equal(isLikelyPii(null as any), false);
  });

  it('sanitizes analytics values safely with truncation and special character handling', () => {
    assert.equal(sanitizeAnalyticsValue('EU-Quarter Map'), 'eu-quarter-map');
    assert.equal(sanitizeAnalyticsValue(123.45), '123.45');
    assert.equal(sanitizeAnalyticsValue(Number.NaN), '');
    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue({}), '');
    assert.equal(sanitizeAnalyticsValue(() => {}), '');
    assert.equal(sanitizeAnalyticsValue(Symbol('test')), '');

    const longStr = 'a'.repeat(100);
    const sanitizedLong = sanitizeAnalyticsValue(longStr);
    assert.equal(sanitizedLong.length, 64);
  });

  it('sanitizes analytics params with search filter special logic and PII omission', () => {
    const cleanTab = sanitizeAnalyticsParams('tab_switch', {
      tab_name: 'dashboard',
      ui_lang: 'en',
      invalid_param: 'should-be-dropped',
      email_param: 'user@example.com',
    });
    assert.equal(cleanTab.tab_name, 'dashboard');
    assert.equal(cleanTab.ui_lang, 'en');
    assert.equal(cleanTab.invalid_param, undefined);
    assert.equal(cleanTab.email_param, undefined);

    const cleanSearch = sanitizeAnalyticsParams('map_filter_change', {
      filter_type: 'search',
      filter_value: 'Brussels Central',
    });
    assert.equal(cleanSearch.filter_type, 'search');
    assert.equal(cleanSearch.filter_value, 'active');

    const cleanClearedSearch = sanitizeAnalyticsParams('map_filter_change', {
      filter_type: 'search',
      filter_value: 'cleared',
    });
    assert.equal(cleanClearedSearch.filter_value, 'cleared');

    const invalidEvent = sanitizeAnalyticsParams('invalid_event_name' as any, { tab_name: 'dashboard' });
    assert.deepEqual(invalidEvent, {});

    const invalidParams = sanitizeAnalyticsParams('tab_switch', null as any);
    assert.deepEqual(invalidParams, {});
  });

  it('handles setAnalyticsContext and trackEvent securely without window or with window mocks', () => {
    assert.doesNotThrow(() => {
      setAnalyticsContext({
        ui_lang: 'fr',
        ui_theme: 'dark',
        tab_name: 'analytics',
      });
      setAnalyticsContext(null as any);
      setAnalyticsContext([] as any);
    });

    assert.doesNotThrow(() => {
      trackEvent('tab_switch', {
        tab_name: 'dashboard',
        ui_lang: 'en',
      });
      trackEvent('invalid_event' as any, {} as any);
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    try {
      let trackedName: string | null = null;
      let trackedParams: any = null;
      let contextSet: any = null;

      g.window = {
        ndTrack: (name: string, params: any) => {
          trackedName = name;
          trackedParams = params;
        },
        ndSetContext: (ctx: any) => {
          contextSet = ctx;
        },
      };

      trackEvent('theme_change', { ui_theme: 'dark' });
      assert.equal(trackedName, 'theme_change');
      assert.equal(trackedParams.ui_theme, 'dark');

      setAnalyticsContext({ ui_lang: 'nl' });
      assert.equal(contextSet.ui_lang, 'nl');
    } finally {
      g.window = prevWindow;
    }
  });
});
