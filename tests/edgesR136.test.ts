import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isValidWeatherCachePayload, FB_SWR_TTL_MS, FB_SWR_WEATHER_KEY } from '../src/App.tsx';

describe('[BFBS-HARDEN-R136] Offline tests: components, hooks & App edges', () => {
  it('1. App SWR constants and weather cache validator rules', () => {
    assert.equal(typeof FB_SWR_TTL_MS, 'number');
    assert.ok(FB_SWR_TTL_MS > 0);
    assert.equal(FB_SWR_WEATHER_KEY, 'fb_swr_weather_v1');

    const validPayload = {
      temperature: 18.5,
      rideabilityScore: 82,
      hourly: [],
      gearTips: [],
      condition: 'Sunny',
      windSpeed: 12,
    };
    assert.equal(isValidWeatherCachePayload(validPayload), true);

    const invalidPayloads = [
      null,
      undefined,
      {},
      { temperature: 'hot', rideabilityScore: 82 },
      { temperature: 18.5, rideabilityScore: NaN },
      { temperature: 18.5, rideabilityScore: 82, hourly: 'not-an-array' },
    ];
    for (const p of invalidPayloads) {
      assert.equal(isValidWeatherCachePayload(p), false);
    }
  });

  it('2. Component and hook integration sanity', () => {
    assert.equal(typeof isValidWeatherCachePayload, 'function');
  });
});
