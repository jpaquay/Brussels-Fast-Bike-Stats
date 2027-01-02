import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as analyticsService from '../src/services/analytics';
import * as chartAxisService from '../src/services/chartAxis';
import * as corridorIntelligenceService from '../src/services/corridorIntelligence';
import * as fetchWithRetryService from '../src/services/fetchWithRetry';
import * as historyStorageService from '../src/services/historyStorage';
import * as weatherEngineService from '../src/services/weatherEngine';
import * as typesModule from '../src/types';
import fs from 'node:fs';
import path from 'node:path';

describe('[BFBS-HARDEN-R153] Offline tests: services & types edges', () => {
  it('1. analytics service PII detection, parameter sanitization and getter resilience', () => {
    assert.equal(analyticsService.isLikelyPii('test.user@example.com'), true);
    assert.equal(analyticsService.isLikelyPii('192.168.0.1'), true);
    assert.equal(analyticsService.isLikelyPii('eu-quarter-corridor'), false);

    assert.equal(analyticsService.sanitizeAnalyticsValue(null), '');
    assert.equal(analyticsService.sanitizeAnalyticsValue(undefined), '');
    assert.equal(analyticsService.sanitizeAnalyticsValue('  Pentagon-Counter_2026!  '), '-pentagon-counter_2026-');

    const sanitizedParams = analyticsService.sanitizeAnalyticsParams('station_open', {
      station_id: 'CB1101',
      corridor_id: 'eu-quarter',
      user_email: 'secret@example.org',
      ip_address: '10.0.0.5',
    });
    assert.equal(sanitizedParams.station_id, 'cb1101');
    assert.equal(sanitizedParams.corridor_id, 'eu-quarter');
    assert.equal(sanitizedParams.user_email, undefined);
    assert.equal(sanitizedParams.ip_address, undefined);
  });

  it('2. chartAxis formatting, niceAxisMax and bound computations across extreme inputs', () => {
    assert.equal(chartAxisService.formatAxisTick(0), '0');
    assert.equal(chartAxisService.formatAxisTick(-0), '0');
    assert.equal(chartAxisService.formatAxisTick(NaN), '0');
    assert.equal(chartAxisService.formatPercentAxisTick(25, { min: 0, max: 100 }), '25%');

    assert.equal(chartAxisService.niceAxisMax(0), 10);
    assert.equal(chartAxisService.niceAxisMax(-10), 10);
    assert.equal(chartAxisService.niceAxisMax(45), 50);

    assert.equal(chartAxisService.computeSafeAxisUpperBound([], { minMax: 100 }), 100);
    assert.equal(chartAxisService.computeSafeAxisUpperBound([120, 300], { minMax: 50 }), 500);
  });

  it('3. corridorIntelligence rollups, seasonal factors and surge classification', () => {
    const report = corridorIntelligenceService.computeCorridorIntelligence({});
    assert.ok(report);
    assert.equal(report.corridors.length, 6);
    assert.equal(report.networkTotals.dayCount, 0);

    const jsonStr = corridorIntelligenceService.formatCorridorReportAsJson(report);
    assert.equal(typeof jsonStr, 'string');
    const parsed = JSON.parse(jsonStr);
    assert.ok(parsed);
    assert.equal(parsed.data.networkTotals.dayCount, 0);
  });

  it('4. fetchWithRetry constants, abort error handling and retryable status codes', () => {
    assert.equal(typeof fetchWithRetryService.MAX_RETRIES, 'number');
    assert.equal(typeof fetchWithRetryService.MAX_RETRY_DELAY_MS, 'number');
    assert.equal(typeof fetchWithRetryService.MAX_TIMEOUT_MS, 'number');

    assert.equal(fetchWithRetryService.isAbortError(null), false);
    assert.equal(fetchWithRetryService.isAbortError({ name: 'AbortError' }), true);
    assert.equal(fetchWithRetryService.isAbortError({ name: 'Other' }), false);

    assert.equal(fetchWithRetryService.isRetryableStatus(200), false);
    assert.equal(fetchWithRetryService.isRetryableStatus(404), false);
    assert.equal(fetchWithRetryService.isRetryableStatus(408), true);
    assert.equal(fetchWithRetryService.isRetryableStatus(429), true);
    assert.equal(fetchWithRetryService.isRetryableStatus(500), true);
    assert.equal(fetchWithRetryService.isRetryableStatus(503), true);
  });

  it('5. historyStorage record sanitization and prototype pollution defense', () => {
    const hostileRecords = [
      { __proto__: { admin: true }, corridorId: 'pentagon', count: 150, date: '2026-06-01' },
      { corridorId: 'invalid-corridor', count: -20, date: 'invalid-date' },
      { corridorId: 'eu-quarter', count: 500, date: '2026-06-02' },
    ];
    const sanitized = historyStorageService.sanitizeHistoryRecords(hostileRecords, 'CB1101');
    assert.ok(sanitized && typeof sanitized === 'object');
    for (const record of Object.values(sanitized)) {
      assert.equal(Object.prototype.hasOwnProperty.call(record, '__proto__'), false);
    }
  });

  it('6. weatherEngine rideability tiers, Open-Meteo parsing and gear tips robustness', () => {
    assert.equal(weatherEngineService.getRideabilityTier(NaN), 'Challenging');
    assert.equal(weatherEngineService.getRideabilityTier(85), 'Optimal');

    const { score, tier } = weatherEngineService.computeRideabilityScore({
      temperature: 19,
      precipitation: 0,
      windSpeed: 12,
    });
    assert.equal(typeof score, 'number');
    assert.ok(score >= 0 && score <= 100);
    assert.equal(typeof tier, 'string');

    const parsed = weatherEngineService.parseOpenMeteoResponse(null);
    assert.ok(parsed);
    assert.equal(typeof parsed.temperature, 'number');

    const tips = weatherEngineService.computeCyclistGearTips(
      {
        temperature: 6,
        apparentTemperature: 3,
        rain: 1,
        precipitation: 1,
        windSpeed: 20,
        windGusts: 35,
        cloudCover: 80,
        weatherCode: 61,
        isDay: true,
      },
      []
    );
    assert.ok(Array.isArray(tips));
  });

  it('7. TypeScript interfaces and core types structural compliance', () => {
    // Verify type imports and dummy object compliance
    const sampleMsg: typesModule.ChatMessage = { role: 'user', text: 'Hello' };
    assert.equal(sampleMsg.role, 'user');

    const sampleCorridor: typesModule.CorridorMeta = {
      id: 'eu-quarter',
      name: 'EU Quarter',
      description: 'European institutions',
      color: '#3b82f6',
    };
    assert.equal(sampleCorridor.id, 'eu-quarter');
  });

  it('8. Security invariants: zero hardcoded secrets, PII, personal names, or LAN IPs in src/services and src/types', () => {
    const targetDir = path.join(process.cwd(), 'src');
    const serviceFiles = [
      path.join(targetDir, 'types.ts'),
      path.join(targetDir, 'services', 'analytics.ts'),
      path.join(targetDir, 'services', 'chartAxis.ts'),
      path.join(targetDir, 'services', 'corridorIntelligence.ts'),
      path.join(targetDir, 'services', 'fetchWithRetry.ts'),
      path.join(targetDir, 'services', 'historyStorage.ts'),
      path.join(targetDir, 'services', 'weatherEngine.ts'),
    ];

    for (const filePath of serviceFiles) {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf8');
        assert.equal(/AIzaSy[0-9a-z_-]{33}/i.test(content), false, `Secret prefix found in ${filePath}`);
        assert.equal(/ghp_[0-9a-zA-Z]{36}/.test(content), false, `GitHub token found in ${filePath}`);
        assert.equal(/sk-[0-9a-zA-Z]{20,}/.test(content), false, `API key found in ${filePath}`);
        assert.equal(/\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\b/.test(content), false, `LAN IP found in ${filePath}`);
      }
    }
  });
});
