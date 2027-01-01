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

describe('[BFBS-HARDEN-R145] Offline tests: services & types edges', () => {
  it('1. analytics service PII redaction and parameter sanitization strict edges', () => {
    assert.ok(Array.isArray(ALLOWED_GA4_EVENTS));
    assert.ok(Array.isArray(ALLOWED_GA4_PARAMS));

    assert.equal(isLikelyPii('user@example.com'), true);
    assert.equal(isLikelyPii('192.168.1.50'), true);
    assert.equal(isLikelyPii('corridor-pentagon-safe'), false);

    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue(123), '123');
    assert.equal(sanitizeAnalyticsValue('  Pentagon_Station #1  '), '-pentagon_station-1-');

    const sanitized = sanitizeAnalyticsParams('station_open', {
      station_id: 'CB1101',
      corridor_id: 'pentagon',
      user_email: 'test@example.com',
      ip_address: '10.0.0.1',
    });
    assert.equal(sanitized.station_id, 'cb1101');
    assert.equal(sanitized.corridor_id, 'pentagon');
    assert.equal(sanitized.user_email, undefined);
    assert.equal(sanitized.ip_address, undefined);
  });

  it('2. chartAxis formatting and bound calculations robust across extreme inputs', () => {
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(-0), '0');
    assert.equal(formatAxisTick(NaN), '0');
    assert.equal(formatAxisTick(1500), '1.5k');
    assert.equal(formatAxisTick(2500000), '2.5M');

    assert.equal(formatPercentAxisTick(45.67, { min: 0, max: 100 }), '45.7%');
    assert.equal(formatPercentAxisTick(150, { min: 0, max: 100 }), '100%');
    assert.equal(formatPercentAxisTick(-20, { min: 0, max: 100 }), '0%');

    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(-10), 10);
    assert.equal(niceAxisMax(37), 50);

    assert.equal(computeSafeAxisUpperBound([], { minMax: 100 }), 100);
    assert.equal(computeSafeAxisUpperBound([NaN, Infinity], { minMax: 50 }), 50);
    assert.equal(computeSafeAxisUpperBound([120], { minMax: 100 }), 200);
  });

  it('3. corridorIntelligence service seasonality and surge classification edges', () => {
    assert.equal(typeof getSeasonalMultiplier(0), 'number');
    assert.equal(getSeasonalMultiplier(NaN), 1);
    assert.equal(getSeasonalMultiplier(15), getSeasonalMultiplier(3)); // modulo 12

    assert.equal(classifySurgeStatus(30), 'surge');
    assert.equal(classifySurgeStatus(15), 'elevated');
    assert.equal(classifySurgeStatus(0), 'normal');
    assert.equal(classifySurgeStatus(-30), 'quiet');
    assert.equal(classifySurgeStatus(NaN), 'normal');

    const report = computeCorridorIntelligence(null, {});
    assert.ok(report);
    assert.equal(typeof report.seasonalFactor, 'number');
    assert.ok(Array.isArray(report.corridors));

    const jsonReport = formatCorridorReportAsJson(report);
    assert.equal(typeof jsonReport, 'string');
  });

  it('4. fetchWithRetry helpers and constant boundaries', () => {
    assert.equal(typeof MAX_RETRIES, 'number');
    assert.equal(typeof MAX_RETRY_DELAY_MS, 'number');
    assert.equal(typeof MAX_TIMEOUT_MS, 'number');

    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError({ name: 'AbortError' }), true);
    assert.equal(isAbortError({ name: 'TypeError' }), false);

    assert.equal(isRetryableStatus(200), false);
    assert.equal(isRetryableStatus(404), false);
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(NaN), false);
  });

  it('5. historyStorage record sanitization edges', () => {
    const raw = [
      { corridorId: 'pentagon', count: 120, date: '2026-03-01' },
    ];
    const sanitized = sanitizeHistoryRecords(raw, 'CB1101');
    assert.ok(sanitized);
  });

  it('6. weatherEngine rideability, parser and gear tips edges', () => {
    assert.equal(getRideabilityTier(NaN), 'Challenging');
    assert.equal(getRideabilityTier(85), 'Optimal');

    const { score, tier } = computeRideabilityScore({
      temperature: 18,
      precipitation: 0,
      windSpeed: 12,
    });
    assert.equal(typeof score, 'number');
    assert.equal(typeof tier, 'string');

    const parsed = parseOpenMeteoResponse(null);
    assert.ok(parsed);

    const tips = computeCyclistGearTips(
      {
        temperature: 15,
        apparentTemperature: 14,
        rain: 0,
        precipitation: 0,
        windSpeed: 10,
        windGusts: 15,
        cloudCover: 20,
        weatherCode: 0,
        isDay: true,
      },
      []
    );
    assert.ok(Array.isArray(tips));
  });

  it('7. TypeScript interfaces and types structural compliance check', () => {
    const chatMsg: ChatMessage = { role: 'user', text: 'Hello' };
    assert.equal(chatMsg.role, 'user');

    const vizData: VisualizationData = { time: '08:00', count: 42 };
    assert.equal(vizData.count, 42);

    const histRep: HistoricalReport = { id: 'r1', month: 'March', count: 1500 };
    assert.equal(histRep.id, 'r1');

    const corridorMeta: CorridorMeta = {
      id: 'pentagon',
      name: 'Pentagon',
      description: 'Inner ring',
      color: '#ff0000',
    };
    assert.equal(corridorMeta.id, 'pentagon');
  });
});
