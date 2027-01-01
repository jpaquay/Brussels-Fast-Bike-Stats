import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_GA4_EVENTS,
  ALLOWED_GA4_PARAMS,
  sanitizeAnalyticsValue,
  sanitizeAnalyticsParams,
  isLikelyPii,
} from '../src/services/analytics';
import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis';
import {
  getSeasonalMultiplier,
  classifySurgeStatus,
  computeCorridorIntelligence,
  formatCorridorReportAsJson,
} from '../src/services/corridorIntelligence';
import {
  isAbortError,
  isRetryableStatus,
  MAX_RETRIES,
  MAX_RETRY_DELAY_MS,
  MAX_TIMEOUT_MS,
} from '../src/services/fetchWithRetry';
import {
  sanitizeHistoryRecords,
} from '../src/services/historyStorage';
import {
  getRideabilityTier,
  computeRideabilityScore,
  parseOpenMeteoResponse,
  computeCyclistGearTips,
} from '../src/services/weatherEngine';
import type {
  ChatMessage,
  VisualizationData,
  HistoricalReport,
  CorridorId,
  CorridorMeta,
  StationCoordinates,
  StationMetadata,
  LiveCounterReading,
  LiveCounterMap,
  SurgeStatus,
  StationMomentum,
  EcologicalImpact,
  CorridorRollup,
  NetworkTotals,
  CorridorIntelligenceReport,
  TelemetryFreshness,
  HistoricalCountRecord,
  HistoricalCountsResponse,
  MonthlySeriesRow,
  AnnualTotalEntry,
  AggregatedStatsResponse,
} from '../src/types';

describe('[BFBS-HARDEN-R149] Offline tests: services & types edges', () => {
  it('1. analytics service PII redaction, token families & parameter sanitization edges', () => {
    assert.ok(Array.isArray(ALLOWED_GA4_EVENTS));
    assert.ok(Array.isArray(ALLOWED_GA4_PARAMS));

    assert.equal(isLikelyPii('user@example.com'), true);
    assert.equal(isLikelyPii('192.168.1.100'), true);
    assert.equal(isLikelyPii('safe-corridor-id'), false);

    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue(999), '999');
    assert.equal(sanitizeAnalyticsValue('  Pentagon_Ring #1  '), '-pentagon_ring-1-');

    const sanitized = sanitizeAnalyticsParams('station_open', {
      station_id: 'CB1101',
      corridor_id: 'pentagon',
      user_email: 'secret@domain.org',
      ip_address: '127.0.0.1',
    });
    assert.equal(sanitized.station_id, 'cb1101');
    assert.equal(sanitized.corridor_id, 'pentagon');
    assert.equal(sanitized.user_email, undefined);
    assert.equal(sanitized.ip_address, undefined);
  });

  it('2. chartAxis precision, negative zero & extreme formatting edges', () => {
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(-0), '0');
    assert.equal(formatAxisTick(NaN), '0');
    assert.equal(formatAxisTick(1250), '1.3k');
    assert.equal(formatAxisTick(3200000), '3.2M');

    assert.equal(formatPercentAxisTick(50, { min: 0, max: 100 }), '50%');
    assert.equal(formatPercentAxisTick(120, { min: 0, max: 100 }), '100%');
    assert.equal(formatPercentAxisTick(-10, { min: 0, max: 100 }), '0%');

    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(-5), 10);
    assert.equal(niceAxisMax(45), 50);

    assert.equal(computeSafeAxisUpperBound([], { minMax: 100 }), 100);
    assert.equal(computeSafeAxisUpperBound([NaN, Infinity], { minMax: 75 }), 75);
    assert.equal(computeSafeAxisUpperBound([200], { minMax: 100 }), 250);
  });

  it('3. corridorIntelligence seasonality, surge classification & serialization edges', () => {
    assert.equal(typeof getSeasonalMultiplier(1), 'number');
    assert.equal(getSeasonalMultiplier(NaN), 1);
    assert.equal(getSeasonalMultiplier(13), getSeasonalMultiplier(1));

    assert.equal(classifySurgeStatus(25), 'surge');
    assert.equal(classifySurgeStatus(12), 'elevated');
    assert.equal(classifySurgeStatus(0), 'normal');
    assert.equal(classifySurgeStatus(-25), 'quiet');
    assert.equal(classifySurgeStatus(NaN), 'normal');

    const report = computeCorridorIntelligence(null, {});
    assert.ok(report);
    assert.equal(typeof report.seasonalFactor, 'number');
    assert.ok(Array.isArray(report.corridors));

    const jsonText = formatCorridorReportAsJson(report);
    assert.equal(typeof jsonText, 'string');
    assert.ok(jsonText.length > 0);
  });

  it('4. fetchWithRetry error classification and constant boundaries', () => {
    assert.equal(typeof MAX_RETRIES, 'number');
    assert.equal(typeof MAX_RETRY_DELAY_MS, 'number');
    assert.equal(typeof MAX_TIMEOUT_MS, 'number');

    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError({ name: 'AbortError' }), true);
    assert.equal(isAbortError({ name: 'OtherError' }), false);

    assert.equal(isRetryableStatus(200), false);
    assert.equal(isRetryableStatus(404), false);
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(NaN), false);
  });

  it('5. historyStorage record sanitization edge cases', () => {
    const rawRecords = [
      { corridorId: 'pentagon', count: 450, date: '2026-03-01' },
    ];
    const cleanRecords = sanitizeHistoryRecords(rawRecords, 'CB1101');
    assert.equal(typeof cleanRecords, 'object');
    assert.ok(cleanRecords !== null);
  });

  it('6. weatherEngine rideability, parser and gear tips edges', () => {
    assert.equal(getRideabilityTier(NaN), 'Challenging');
    assert.equal(getRideabilityTier(90), 'Optimal');

    const { score, tier } = computeRideabilityScore({
      temperature: 20,
      precipitation: 0,
      windSpeed: 10,
    });
    assert.equal(typeof score, 'number');
    assert.equal(typeof tier, 'string');

    const parsed = parseOpenMeteoResponse(null);
    assert.ok(parsed);

    const gearTips = computeCyclistGearTips(
      {
        temperature: 12,
        apparentTemperature: 11,
        rain: 0,
        precipitation: 0,
        windSpeed: 15,
        windGusts: 20,
        cloudCover: 50,
        weatherCode: 1,
        isDay: true,
      },
      []
    );
    assert.ok(Array.isArray(gearTips));
  });

  it('7. TypeScript interfaces and core types structural compliance', () => {
    const chatMsg: ChatMessage = { role: 'model', text: 'Ready' };
    assert.equal(chatMsg.role, 'model');

    const viz: VisualizationData = { time: '12:00', count: 128 };
    assert.equal(viz.count, 128);

    const hist: HistoricalReport = { id: 'h1', month: 'April', count: 2200 };
    assert.equal(hist.id, 'h1');

    const meta: CorridorMeta = {
      id: 'pentagon' as CorridorId,
      name: 'Pentagon Ring',
      description: 'Inner loop',
      color: '#00ff00',
    };
    assert.equal(meta.id, 'pentagon');
  });
});
