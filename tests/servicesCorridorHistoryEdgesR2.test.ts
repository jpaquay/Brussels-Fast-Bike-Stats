import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  computeStationMomentum,
  calculateEcologicalImpact,
  computeCorridorRollups,
  getTopMovers,
  computeCorridorIntelligence,
  neutralizeCsvFormula,
  escapeCsvField,
  formatCorridorReportAsCsv,
  formatCorridorsSummaryAsCsv,
  getSeasonalMultiplier,
  classifySurgeStatus
} from '../src/services/corridorIntelligence';

import {
  sanitizeDateRange,
  sanitizeHistoryRecords,
  isQuotaError,
  pruneCacheDirIfNeeded,
  getHistoricalCounts,
  VALID_COUNTERS
} from '../src/services/historyStorage';

import {
  fetchWithRetry,
  isAbortError,
  isRetryableStatus,
  MAX_RETRIES
} from '../src/services/fetchWithRetry';

import { STATIONS } from '../src/data/stations';

describe('CorridorIntelligence Edge Cases & R2 Hardening', () => {
  it('handles null, undefined, NaN, and boundary inputs in computeStationMomentum', () => {
    const sampleStation = STATIONS[0];
    const resNull = computeStationMomentum(sampleStation, null);
    assert.equal(resNull.stationId, sampleStation.id);
    assert.equal(resNull.liveDayCount, 0);

    const resNaN = computeStationMomentum(sampleStation, { day_cnt: NaN, hour_cnt: Infinity, cnt_time: '' });
    assert.equal(resNaN.liveDayCount, 0);
    assert.equal(resNaN.liveHourCount, 0);
    assert.equal(resNaN.observedAt, null);
  });

  it('handles negative, non-finite, and extreme values in calculateEcologicalImpact', () => {
    const neg = calculateEcologicalImpact(-500);
    assert.equal(neg.totalPassages, 0);
    assert.equal(neg.estimatedKmCycled, 0);

    const nan = calculateEcologicalImpact(NaN);
    assert.equal(nan.totalPassages, 0);

    const inf = calculateEcologicalImpact(Infinity);
    assert.equal(inf.totalPassages, 0);

    const normal = calculateEcologicalImpact(1000);
    assert.equal(normal.totalPassages, 1000);
    assert.ok(normal.estimatedKmCycled > 0);
  });

  it('handles empty and corrupt arrays in computeCorridorRollups and getTopMovers', () => {
    const emptyRollups = computeCorridorRollups(null as any);
    assert.ok(Array.isArray(emptyRollups));
    assert.ok(emptyRollups.length > 0);

    const corruptRollups = computeCorridorRollups([null, undefined, { corridor: 'invalid' }] as any);
    assert.ok(Array.isArray(corruptRollups));

    assert.deepEqual(getTopMovers(null as any, 5), []);
    assert.deepEqual(getTopMovers([], -1), []);
    assert.deepEqual(getTopMovers([], 0), []);
    assert.deepEqual(getTopMovers([], 'invalid' as any), []);
  });

  it('guards computeCorridorIntelligence against non-object liveData and custom options', () => {
    const resString = computeCorridorIntelligence('malformed' as any, { topMoversLimit: 2, seasonalFactor: 1.5 });
    assert.ok(resString.generatedAt);
    assert.equal(resString.seasonalFactor, 1.5);
    assert.ok(resString.topMovers.length <= 2);

    const resArray = computeCorridorIntelligence(
      ['not-an-object'] as any,
      { asOfDate: new Date('2026-06-15T12:00:00Z') }
    );
    assert.ok(resArray.networkTotals);
  });

  it('neutralizes formula injection and escapes CSV fields robustly', () => {
    assert.equal(neutralizeCsvFormula('=SUM(A1)'), "'=SUM(A1)");
    assert.equal(neutralizeCsvFormula('+123'), "'+123");
    assert.equal(neutralizeCsvFormula('-456'), "'-456");
    assert.equal(neutralizeCsvFormula('@cmd'), "'@cmd");
    assert.equal(neutralizeCsvFormula('\ttab'), "'\ttab");
    assert.equal(neutralizeCsvFormula(null as any), '');
    // @ts-expect-error testing symbol
    assert.equal(neutralizeCsvFormula(Symbol('test')), '');

    assert.equal(escapeCsvField(null), '');
    assert.equal(escapeCsvField(undefined), '');
    assert.equal(escapeCsvField(123.45), '123.45');
    assert.equal(escapeCsvField(NaN), '');
    assert.equal(escapeCsvField(Infinity), '');
    assert.equal(escapeCsvField(true), 'true');
    assert.equal(escapeCsvField(false), 'false');
    assert.equal(escapeCsvField('hello, world'), '"hello, world"');
    assert.equal(escapeCsvField('say "hello"'), '"say ""hello"""');

    const mockReport = computeCorridorIntelligence(null);
    const csvReport = formatCorridorReportAsCsv(mockReport);
    assert.ok(csvReport.includes('station_id'));

    const csvSummary = formatCorridorsSummaryAsCsv(mockReport.corridors);
    assert.ok(csvSummary.includes('corridor'));

    assert.equal(getSeasonalMultiplier(NaN), 1);
    assert.equal(classifySurgeStatus(NaN), 'normal');
  });
});

describe('HistoryStorage Edge Cases & R2 Hardening', () => {
  it('sanitizes date ranges under extreme and malformed inputs', () => {
    const valid = sanitizeDateRange('20250601', '20250610');
    assert.equal(valid.startDate, '20250601');
    assert.equal(valid.endDate, '20250610');

    // @ts-expect-error testing invalid args
    const invalid = sanitizeDateRange(12345, null);
    assert.ok(invalid.startDate);
    assert.ok(invalid.endDate);

    const outOfBounds = sanitizeDateRange('20100101', '20991231');
    assert.ok(outOfBounds.startDate);
    assert.ok(outOfBounds.endDate);
  });

  it('sanitizes history records and guards against prototype pollution', () => {
    const malicious = {
      '__proto__': { polluted: true },
      'constructor': { bad: true },
      'prototype': { bad: true },
      'valid_2025-06-01': {
        featureID: 'CB1101',
        count_date: '2025-06-01',
        count: 1500
      },
      'invalid_date': {
        featureID: 'CB1101',
        count_date: 'not-a-date',
        count: 100
      },
      'negative_count': {
        featureID: 'CB1101',
        count_date: '2025-06-02',
        count: -10
      },
      'nan_count': {
        featureID: 'CB1101',
        count_date: '2025-06-03',
        count: NaN
      },
      'valid_series': [100, 200, 300, NaN, -5, Infinity]
    };

    const cleaned = sanitizeHistoryRecords(malicious, 'CB1101');
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'constructor'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'prototype'), false);
    assert.ok(cleaned['valid_2025-06-01']);
    assert.equal(cleaned['invalid_date'], undefined);
    assert.equal(cleaned['negative_count'], undefined);
    assert.equal(cleaned['nan_count'], undefined);
    assert.deepEqual(cleaned['valid_series'], [100, 200, 300]);

    // Non-record inputs
    assert.deepEqual(sanitizeHistoryRecords(null, 'CB1101'), {});
    assert.deepEqual(sanitizeHistoryRecords([], 'CB1101'), {});
  });

  it('correctly identifies quota errors and prunes cache directories safely', () => {
    assert.equal(isQuotaError({ code: 'ENOSPC' }), true);
    assert.equal(isQuotaError({ code: 'EDQUOT' }), true);
    assert.equal(isQuotaError({ name: 'QuotaExceededError' }), true);
    assert.equal(isQuotaError(null), false);
    assert.equal(isQuotaError('string-error'), false);

    const nonExistentDir = path.join(os.tmpdir(), 'non-existent-bbbc-dir-' + Math.random());
    assert.equal(pruneCacheDirIfNeeded(nonExistentDir, 10), 0);
  });

  it('fetches historical counts with fallback when offline', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error('Network error');
    };

    try {
      const res = await getHistoricalCounts('CB1101', '20250501', '20250503');
      assert.equal(res.source, 'synthetic');
      assert.ok(res.data);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('FetchWithRetry Edge Cases & R2 Hardening', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('correctly classifies abort errors and retryable status codes', () => {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    assert.equal(isAbortError(abortErr), true);
    assert.equal(isAbortError(new Error('Normal')), false);
    assert.equal(isAbortError(null), false);

    assert.equal(isRetryableStatus(408), true);
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(599), true);
    assert.equal(isRetryableStatus(200), false);
    assert.equal(isRetryableStatus(404), false);
    assert.equal(isRetryableStatus(NaN), false);
    // @ts-expect-error testing invalid status
    assert.equal(isRetryableStatus('500'), false);
  });

  it('throws immediately when caller signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await assert.rejects(
      async () => {
        await fetchWithRetry('https://example.com/api', { signal: controller.signal });
      },
      (err: any) => isAbortError(err)
    );
  });

  it('retries on transient status codes and succeeds eventually', async () => {
    let attempts = 0;
    globalThis.fetch = (async () => {
      attempts++;
      if (attempts < 3) {
        return new Response('Rate limited', { status: 429 });
      }
      return new Response('OK', { status: 200 });
    }) as typeof fetch;

    const res = await fetchWithRetry('https://example.com/api', {}, { retries: 3, retryDelayMs: 10 });
    assert.equal(res.status, 200);
    assert.equal(attempts, 3);
  });

  it('fails after exhausting maxRetries on retryable status', async () => {
    let attempts = 0;
    globalThis.fetch = (async () => {
      attempts++;
      return new Response('Service Unavailable', { status: 503 });
    }) as typeof fetch;

    const res = await fetchWithRetry('https://example.com/api', {}, { retries: 2, retryDelayMs: 10 });
    assert.equal(res.status, 503);
    assert.equal(attempts, 3); // initial + 2 retries
  });

  it('handles per-attempt timeout and retries or fails accordingly', async () => {
    let attempts = 0;
    globalThis.fetch = (async (_url: any, init: any) => {
      attempts++;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as unknown as typeof fetch;

    await assert.rejects(
      async () => {
        await fetchWithRetry('https://example.com/api', {}, { retries: 1, timeoutMs: 20, retryDelayMs: 10 });
      },
      (err: any) => isAbortError(err)
    );
    assert.ok(attempts >= 1);
  });
});
