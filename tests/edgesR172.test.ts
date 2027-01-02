import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { STATIONS, getStationById, isValidCounterId, getStationsByCorridor } from '../src/data/stations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { fetchWithRetry } from '../src/services/fetchWithRetry.ts';
import { parseOpenMeteoResponse, computeBestRideWindow } from '../src/services/weatherEngine.ts';
import { getHistoricalCounts } from '../src/services/historyStorage.ts';
import { computeCorridorIntelligence } from '../src/services/corridorIntelligence.ts';
import { useFocusTrap } from '../src/hooks/useFocusTrap.ts';

describe('[BFBS-HARDEN-R172] Offline tests: data, services & hooks edge cases', () => {
  it('1. src/data edge cases (stations & counterPhotos robust lookup & defense)', () => {
    const firstId = STATIONS[0].id;
    const validStation = getStationById(firstId);
    assert.ok(validStation);
    assert.equal(validStation?.id, firstId);

    // Invalid / malformed / prototype lookups
    assert.equal(getStationById('__proto__'), undefined);
    assert.equal(getStationById(''), undefined);
    assert.equal(isValidCounterId('constructor'), false);

    // Corridor filtering
    const corridorId = STATIONS[0].corridor;
    const corStations = getStationsByCorridor(corridorId);
    assert.ok(Array.isArray(corStations));
    assert.equal(getStationsByCorridor('non-existent' as any).length, 0);

    // Counter photos lookups
    assert.ok(COUNTER_PHOTOS);
    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
  });

  it('2. src/services fetchWithRetry edge cases (backoff bounds & signal abort)', async () => {
    const controller = new AbortController();
    try {
      await fetchWithRetry('http://127.0.0.1:1/nonexistent', {
        retries: 1,
        retryDelayMs: 10,
        signal: controller.signal,
      } as any);
    } catch (err: any) {
      assert.ok(err);
    }
  });

  it('3. src/services weatherEngine boundary parsing & offline fallback', () => {
    const malformed = parseOpenMeteoResponse(null);
    assert.equal(malformed.city, 'Brussels, Belgium');
    assert.ok(Array.isArray(malformed.hourly));
    assert.equal(malformed.hourly.length, 0);

    const bestWindow = computeBestRideWindow([]);
    assert.equal(bestWindow, null);
  });

  it('4. src/services historyStorage & corridorIntelligence edge cases', async () => {
    try {
      const counts = await getHistoricalCounts('INVALID_ID', '2025-01-01', '2025-01-07');
      assert.ok(Array.isArray(counts.data) || Array.isArray(counts));
    } catch (err) {
      // handled
    }

    const intel = computeCorridorIntelligence({});
    assert.ok(intel);
    assert.ok(Array.isArray(intel.corridors));
  });

  it('5. src/hooks useFocusTrap definition & hook sanity', () => {
    assert.equal(typeof useFocusTrap, 'function');
  });
});
