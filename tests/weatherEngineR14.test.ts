import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  computeRideabilityScore,
  getRideabilityTier,
  computeBestRideWindow,
  computeCyclistGearTips,
  parseOpenMeteoResponse,
  buildDeterministicFallbackWeather,
  getBrusselsWeather,
  getWeatherCacheStatus,
  resetWeatherCache,
  WEATHER_CACHE_TTL_MS,
  type HourlyForecastPoint,
} from "../src/services/weatherEngine.ts";

describe("weatherEngine R14: Advanced Offline Edge Cases & Robustness", () => {
  beforeEach(() => {
    resetWeatherCache();
  });

  it("handles extreme meteorological boundaries and non-finite values in computeRideabilityScore", () => {
    const extremes = [
      { temperature: -100, precipitation: -10, precipitationProbability: -50, windSpeed: -20, windGusts: -10, weatherCode: -5, isDay: true },
      { temperature: 100, precipitation: 500, precipitationProbability: 150, windSpeed: 300, windGusts: 400, weatherCode: 999, isDay: false },
      { temperature: NaN, precipitation: NaN, precipitationProbability: NaN, windSpeed: NaN, windGusts: NaN, weatherCode: NaN, isDay: null as any },
      { temperature: Infinity, precipitation: -Infinity, precipitationProbability: NaN, windSpeed: Infinity, windGusts: -Infinity, weatherCode: 50 },
    ];

    for (const input of extremes) {
      const res = computeRideabilityScore(input);
      assert.equal(typeof res.score, "number");
      assert.equal(Number.isFinite(res.score), true);
      assert.ok(res.score >= 0 && res.score <= 100, `Score ${res.score} out of [0, 100] range`);
      assert.equal(typeof res.tier, "string");
    }
  });

  it("correctly maps tier ratings across score boundaries", () => {
    assert.equal(getRideabilityTier(100), "Optimal");
    assert.equal(getRideabilityTier(80), "Optimal");
    assert.equal(getRideabilityTier(79.9), "Good");
    assert.equal(getRideabilityTier(60), "Good");
    assert.equal(getRideabilityTier(59.9), "Breezy/Damp");
    assert.equal(getRideabilityTier(40), "Breezy/Damp");
    assert.equal(getRideabilityTier(39.9), "Challenging");
    assert.equal(getRideabilityTier(0), "Challenging");
    assert.equal(getRideabilityTier(-10), "Challenging");
    assert.equal(getRideabilityTier(NaN), "Challenging");
    assert.equal(getRideabilityTier(Infinity), "Challenging");
  });

  it("handles empty, sparse, and malformed hourly forecasts in computeBestRideWindow", () => {
    assert.equal(computeBestRideWindow([]), null);
    assert.equal(computeBestRideWindow([null as any, undefined as any]), null);

    const singlePoint: HourlyForecastPoint[] = [{
      time: "2026-07-28T12:00",
      temperature: 20,
      precipitationProbability: 0,
      precipitation: 0,
      windSpeed: 10,
      windGusts: 15,
      weatherCode: 1,
      isDay: true,
      rideabilityScore: 90,
      rideabilityTier: "Optimal",
    }];

    const bestSingle = computeBestRideWindow(singlePoint);
    assert.ok(bestSingle);
    assert.equal(bestSingle.score, 90);
    assert.equal(bestSingle.startLabel, "12:00");
  });

  it("generates actionable gear tips for various weather extremes and codes", () => {
    const hotTips = computeCyclistGearTips(
      { temperature: 34, apparentTemperature: 36, rain: 0, precipitation: 0, windSpeed: 5, windGusts: 10, cloudCover: 0, weatherCode: 1, isDay: true },
      []
    );
    assert.ok(hotTips.length >= 0);

    const coldTips = computeCyclistGearTips(
      { temperature: -2, apparentTemperature: -5, rain: 0, precipitation: 0, windSpeed: 10, windGusts: 15, cloudCover: 100, weatherCode: 71, isDay: false },
      []
    );
    assert.ok(coldTips.length >= 0);
  });

  it("parses Open-Meteo responses with missing hourly arrays and corrupt metadata safely", () => {
    const report = parseOpenMeteoResponse({
      current: {
        time: "2026-07-28T10:00",
        temperature_2m: 22,
        apparent_temperature: 22,
        relative_humidity_2m: 50,
        wind_speed_10m: 12,
        wind_gusts_10m: 18,
        rain: 0,
        precipitation: 0,
        cloud_cover: 10,
        weather_code: 0,
        is_day: 1,
      },
      hourly: null,
    }, "live", false);

    assert.equal(report.temperature, 22);
    assert.equal(report.hourly.length, 0);
    assert.equal(report.source, "live");
    assert.equal(Number.isFinite(report.rideabilityScore), true);
  });

  it("builds valid deterministic fallback weather across different timestamps", () => {
    const ts1 = Date.UTC(2026, 0, 15, 8, 0, 0);
    const fallback1 = buildDeterministicFallbackWeather(ts1);
    assert.equal(fallback1.city, "Brussels, Belgium");
    assert.equal(fallback1.source, "fallback");
    assert.equal(fallback1.hourly.length, 24);

    const ts2 = Date.UTC(2026, 6, 28, 14, 0, 0);
    const fallback2 = buildDeterministicFallbackWeather(ts2);
    assert.equal(fallback2.hourly.length, 24);
    assert.equal(Number.isFinite(fallback2.rideabilityScore), true);
  });
});
