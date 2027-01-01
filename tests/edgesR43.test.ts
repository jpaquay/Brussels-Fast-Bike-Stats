import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCorridorIntelligence,
  getSeasonalMultiplier,
  classifySurgeStatus,
  calculateEcologicalImpact,
  getTopMovers,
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
} from '../src/services/fetchWithRetry';

describe('[BFBS-HARDEN-R43] Fail-closed edge hardening for corridorIntelligence & fetchWithRetry', () => {
  it('corridorIntelligence handles malformed liveData, extreme monthIdx, and edge surge thresholds', () => {
    // Malformed liveData
    const reportNull = computeCorridorIntelligence(null);
    assert.ok(reportNull);
    assert.equal(reportNull.networkTotals.dayCount, 0);

    const reportBad = computeCorridorIntelligence({
      cb1101: null,
      cb1102: { day_cnt: NaN, hour_cnt: -10, cnt_time: 123 },
      cb1103: 'invalid-reading' as any,
    } as any);
    assert.ok(reportBad);

    // Extreme monthIdx
    assert.equal(getSeasonalMultiplier(NaN), 1);
    assert.equal(getSeasonalMultiplier(Infinity), 1);
    assert.equal(getSeasonalMultiplier(-1), 0.76); // Dec
    assert.equal(getSeasonalMultiplier(12), 0.72); // Jan

    // Surge thresholds
    assert.equal(classifySurgeStatus(NaN), 'normal');
    assert.equal(classifySurgeStatus(Infinity), 'normal');
    assert.equal(classifySurgeStatus(25.0), 'surge');
    assert.equal(classifySurgeStatus(24.99), 'elevated');
    assert.equal(classifySurgeStatus(10.0), 'elevated');
    assert.equal(classifySurgeStatus(9.99), 'normal');
    assert.equal(classifySurgeStatus(-20.0), 'quiet');
    assert.equal(classifySurgeStatus(-19.99), 'normal');

    // Ecological impact & Top movers edges
    const ecoZero = calculateEcologicalImpact(NaN);
    assert.equal(ecoZero.totalPassages, 0);
    assert.equal(ecoZero.estimatedKmCycled, 0);

    const moversZero = getTopMovers([], -5);
    assert.deepEqual(moversZero, []);

    const moversNaN = getTopMovers('not-an-array' as any, NaN);
    assert.deepEqual(moversNaN, []);

    // CSV and JSON export edges
    const csvReport = formatCorridorReportAsCsv(null as any);
    assert.ok(typeof csvReport === 'string');
    assert.ok(csvReport.includes('station_id'));

    const csvSummary = formatCorridorsSummaryAsCsv(null as any);
    assert.ok(typeof csvSummary === 'string');
    assert.ok(csvSummary.includes('corridor'));

    const jsonReport = formatCorridorReportAsJson(null as any, { pretty: true });
    assert.ok(jsonReport.includes('schema'));

    // Formula neutralization & CSV escaping edges
    assert.equal(neutralizeCsvFormula(null as any), '');
    assert.equal(neutralizeCsvFormula('=SUM(A1:A2)' as any), "'=SUM(A1:A2)");
    assert.equal(escapeCsvField(null), '');
    assert.equal(escapeCsvField(NaN), '');
    assert.equal(escapeCsvField(true), 'true');
    assert.equal(escapeCsvField('hello, world'), '"hello, world"');
  });

  it('fetchWithRetry handles invalid options, non-Error abort reasons, and malformed responses', async () => {
    // isAbortError edge cases
    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError(undefined), false);
    assert.equal(isAbortError('AbortError'), false);
    assert.equal(isAbortError({ name: 123 }), false);
    assert.equal(isAbortError({ name: 'AbortError' }), true);

    const customErr = new Error('custom');
    customErr.name = 'AbortError';
    assert.equal(isAbortError(customErr), true);

    // isRetryableStatus edge cases
    assert.equal(isRetryableStatus(NaN), false);
    assert.equal(isRetryableStatus(Infinity), false);
    assert.equal(isRetryableStatus(200), false);
    assert.equal(isRetryableStatus(503), true);

    // Already aborted signal
    const controller = new AbortController();
    controller.abort('user aborted');
    await assert.rejects(
      () => fetchWithRetry('https://example.com/api', { signal: controller.signal }),
      (err: unknown) => isAbortError(err),
    );

    // Malformed fetch response (not an object)
    let fetchCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      return null as any;
    };
    try {
      await assert.rejects(
        () => fetchWithRetry('https://example.com/api', {}, { retries: 1, retryDelayMs: 0 }),
        (err: unknown) => err instanceof TypeError,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }

    // Non-retryable status and retry exhaustion with extreme options
    let retryCalls = 0;
    globalThis.fetch = async () => {
      retryCalls += 1;
      return { ok: false, status: 500 } as any;
    };
    try {
      const res = await fetchWithRetry(
        'https://example.com/api',
        {},
        {
          retries: -2 as any,
          retryDelayMs: NaN,
          maxDelayMs: Infinity,
          timeoutMs: -100,
        },
      );
      assert.equal(res.status, 500);
      assert.equal(retryCalls, 1); // clamped retries = 0
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
