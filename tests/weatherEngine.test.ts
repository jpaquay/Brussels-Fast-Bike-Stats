import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  computeRideabilityScore,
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

function makeHourlyPoint(
  hour: number,
  overrides: Partial<HourlyForecastPoint> = {}
): HourlyForecastPoint {
  const hh = String(hour).padStart(2, "0");
  const base = {
    time: `2026-07-28T${hh}:00`,
    temperature: 20,
    precipitationProbability: 10,
    precipitation: 0,
    windSpeed: 10,
    windGusts: 15,
    weatherCode: 1,
    isDay: hour >= 7 && hour <= 20,
    ...overrides,
  };
  const { score, tier } = computeRideabilityScore({
    temperature: base.temperature,
    precipitation: base.precipitation,
    precipitationProbability: base.precipitationProbability,
    windSpeed: base.windSpeed,
    windGusts: base.windGusts,
    weatherCode: base.weatherCode,
    isDay: base.isDay,
  });
  return {
    ...base,
    rideabilityScore: overrides.rideabilityScore ?? score,
    rideabilityTier: overrides.rideabilityTier ?? tier,
  };
}

describe("weatherEngine: Rideability Score & Rating Tiers", () => {
  it("scores an ideal dry, mild, calm Brussels day as Optimal (>= 80)", () => {
    const result = computeRideabilityScore({
      temperature: 19.5,
      precipitation: 0,
      precipitationProbability: 5,
      windSpeed: 8,
      windGusts: 14,
      weatherCode: 1,
      isDay: true,
    });
    assert.equal(result.score, 100);
    assert.equal(result.tier, "Optimal");
  });

  it("scores mild breeze or cool evening as Good (60-79)", () => {
    const result = computeRideabilityScore({
      temperature: 9,
      precipitation: 0.2,
      precipitationProbability: 30,
      windSpeed: 22,
      windGusts: 32,
      weatherCode: 3,
      isDay: true,
    });
    assert.ok(result.score >= 60 && result.score < 80, `Expected 60-79, got ${result.score}`);
    assert.equal(result.tier, "Good");
  });

  it("scores wet and gusty conditions as Breezy/Damp (40-59)", () => {
    const result = computeRideabilityScore({
      temperature: 14,
      precipitation: 1.5,
      precipitationProbability: 75,
      windSpeed: 28,
      windGusts: 42,
      weatherCode: 61,
      isDay: true,
    });
    assert.ok(result.score >= 40 && result.score < 60, `Expected 40-59, got ${result.score}`);
    assert.equal(result.tier, "Breezy/Damp");
  });

  it("scores heavy rain + thunderstorm + high gusts as Challenging (< 40) and clamps >= 0", () => {
    const result = computeRideabilityScore({
      temperature: 1,
      precipitation: 8.5,
      precipitationProbability: 95,
      windSpeed: 45,
      windGusts: 70,
      weatherCode: 95,
      isDay: false,
    });
    assert.ok(result.score >= 0 && result.score < 40, `Expected 0-39, got ${result.score}`);
    assert.equal(result.tier, "Challenging");
  });
});

describe("weatherEngine: Best 2-Hour Ride Window Today", () => {
  it("selects the calm, dry 2-hour window over rainy and gusty hours", () => {
    const hourly: HourlyForecastPoint[] = [
      makeHourlyPoint(9, { precipitation: 2.0, precipitationProbability: 85, windGusts: 45 }),
      makeHourlyPoint(10, { precipitation: 1.2, precipitationProbability: 75, windGusts: 40 }),
      makeHourlyPoint(11, { precipitation: 0.5, precipitationProbability: 50, windGusts: 30 }),
      // Optimal dry window: 12:00 - 14:00
      makeHourlyPoint(12, { temperature: 20, precipitation: 0, precipitationProbability: 5, windSpeed: 8, windGusts: 12 }),
      makeHourlyPoint(13, { temperature: 21, precipitation: 0, precipitationProbability: 5, windSpeed: 9, windGusts: 14 }),
      // Afternoon shower
      makeHourlyPoint(14, { precipitation: 1.8, precipitationProbability: 80, windGusts: 38 }),
    ];

    const best = computeBestRideWindow(hourly);
    assert.ok(best, "Expected a best ride window");
    assert.equal(best.startLabel, "12:00");
    assert.equal(best.endLabel, "14:00");
    assert.equal(best.tier, "Optimal");
    assert.equal(best.maxPrecipitationProbability, 5);
    assert.equal(best.maxWindGusts, 14);
  });

  it("returns null for empty hourly array and handles single-hour array", () => {
    assert.equal(computeBestRideWindow([]), null);
    const single = computeBestRideWindow([makeHourlyPoint(15)]);
    assert.ok(single);
    assert.equal(single.startLabel, "15:00");
    assert.equal(single.endLabel, "17:00");
  });
});

describe("weatherEngine: Actionable Cyclist Gear Tips", () => {
  it("advises rain shell, lights, and Canal crosswind on stormy evening", () => {
    const tips = computeCyclistGearTips(
      {
        temperature: 13,
        apparentTemperature: 11,
        rain: 1.2,
        precipitation: 1.2,
        windSpeed: 26,
        windGusts: 44,
        cloudCover: 90,
        weatherCode: 61,
        isDay: false,
      },
      []
    );
    assert.ok(tips.some((t) => /rain shell/i.test(t)), "Missing rain shell tip");
    assert.ok(tips.some((t) => /bike lights/i.test(t)), "Missing lights tip");
    assert.ok(tips.some((t) => /Canal crosswind/i.test(t)), "Missing Canal crosswind advisory");
  });

  it("advises hydration when temperature exceeds 28C", () => {
    const tips = computeCyclistGearTips(
      {
        temperature: 31.5,
        apparentTemperature: 32.0,
        rain: 0,
        precipitation: 0,
        windSpeed: 7,
        windGusts: 12,
        cloudCover: 10,
        weatherCode: 0,
        isDay: true,
      },
      []
    );
    assert.ok(tips.some((t) => /hydration/i.test(t) && />28°C/i.test(t)), "Missing hydration >28°C tip");
  });

  it("returns optimal commuter kit tip when conditions are calm and pleasant", () => {
    const tips = computeCyclistGearTips(
      {
        temperature: 19,
        apparentTemperature: 19,
        rain: 0,
        precipitation: 0,
        windSpeed: 9,
        windGusts: 15,
        cloudCover: 20,
        weatherCode: 1,
        isDay: true,
      },
      [makeHourlyPoint(14, { precipitationProbability: 10, windGusts: 15 })]
    );
    assert.equal(tips.length, 1);
    assert.match(tips[0], /Optimal Brussels cycling kit/i);
  });
});

describe("weatherEngine: Open-Meteo Parsing, 10-min SWR Cache & Deterministic Fallback", () => {
  beforeEach(() => {
    resetWeatherCache();
  });

  it("parses Open-Meteo payload while preserving legacy fields and adding forecast fields", () => {
    const mockRaw = {
      current: {
        time: "2026-07-28T14:00",
        temperature_2m: 22.3,
        apparent_temperature: 21.8,
        relative_humidity_2m: 45,
        wind_speed_10m: 10.5,
        wind_gusts_10m: 18.2,
        rain: 0.0,
        precipitation: 0.0,
        cloud_cover: 20,
        weather_code: 1,
        is_day: 1,
      },
      hourly: {
        time: ["2026-07-28T14:00", "2026-07-28T15:00", "2026-07-28T16:00"],
        temperature_2m: [22.3, 23.0, 22.5],
        precipitation_probability: [5, 10, 15],
        precipitation: [0, 0, 0],
        wind_speed_10m: [10.5, 11.0, 12.0],
        wind_gusts_10m: [18.2, 19.0, 20.0],
        weather_code: [1, 1, 2],
        is_day: [1, 1, 1],
      },
    };

    const report = parseOpenMeteoResponse(mockRaw, "live", false);
    assert.equal(report.city, "Brussels, Belgium");
    assert.equal(report.temperature, 22.3);
    assert.equal(report.windSpeed, 10.5);
    assert.equal(report.windGusts, 18.2);
    assert.equal(report.isDay, true);
    assert.equal(report.rideabilityTier, "Optimal");
    assert.equal(report.hourly.length, 3);
    assert.ok(report.bestRideWindow);
    assert.ok(report.gearTips.length > 0);
  });

  it("never labels overcast December weather as Sunny & Excellent", () => {
    const decBrussels = parseOpenMeteoResponse(
      {
        current: {
          time: "2026-12-24T15:00",
          temperature_2m: 12,
          apparent_temperature: 8.5,
          relative_humidity_2m: 84,
          wind_speed_10m: 22.7,
          wind_gusts_10m: 43.6,
          rain: 0,
          precipitation: 0,
          cloud_cover: 100,
          weather_code: 3,
          is_day: 1,
        },
        hourly: {
          time: ["2026-12-24T15:00", "2026-12-24T16:00"],
          temperature_2m: [12, 11],
          precipitation_probability: [10, 15],
          precipitation: [0, 0],
          wind_speed_10m: [22.7, 20],
          wind_gusts_10m: [43.6, 38],
          weather_code: [3, 3],
          is_day: [1, 0],
        },
      },
      "live",
      false
    );
    assert.notEqual(decBrussels.condition, "Sunny & Excellent");
    assert.equal(decBrussels.condition, "Breezy & Overcast");

    const calmOvercast = parseOpenMeteoResponse(
      {
        current: {
          time: "2026-12-24T15:00",
          temperature_2m: 12,
          apparent_temperature: 10,
          relative_humidity_2m: 84,
          wind_speed_10m: 10,
          wind_gusts_10m: 16,
          rain: 0,
          precipitation: 0,
          cloud_cover: 100,
          weather_code: 3,
          is_day: 1,
        },
      },
      "live",
      false
    );
    assert.equal(calmOvercast.condition, "Overcast");
  });

  it("uses 10-minute SWR cache and serves stale-cache when TTL expires", async () => {
    let clock = 1_700_000_000_000;
    let fetchCalls = 0;

    const mockFetch = (async () => {
      fetchCalls++;
      return new Response(
        JSON.stringify({
          current: {
            time: "2026-07-28T14:00",
            temperature_2m: 18 + fetchCalls,
            apparent_temperature: 18 + fetchCalls,
            relative_humidity_2m: 50,
            wind_speed_10m: 10,
            wind_gusts_10m: 16,
            rain: 0,
            precipitation: 0,
            cloud_cover: 20,
            weather_code: 1,
            is_day: 1,
          },
          hourly: {
            time: ["2026-07-28T14:00", "2026-07-28T15:00"],
            temperature_2m: [19, 20],
            precipitation_probability: [10, 10],
            precipitation: [0, 0],
            wind_speed_10m: [10, 10],
            wind_gusts_10m: [16, 16],
            weather_code: [1, 1],
            is_day: [1, 1],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    // 1. Cold fetch -> live
    const first = await getBrusselsWeather({ fetchFn: mockFetch, nowFn: () => clock });
    assert.equal(first.source, "live");
    assert.equal(first.stale, false);
    assert.equal(fetchCalls, 1);

    // 2. Within 10 minutes -> fresh cache hit, zero extra fetches
    clock += 60_000;
    const second = await getBrusselsWeather({ fetchFn: mockFetch, nowFn: () => clock });
    assert.equal(second.source, "cache");
    assert.equal(second.stale, false);
    assert.equal(fetchCalls, 1);

    // 3. Past 10 minutes -> SWR returns stale-cache immediately and revalidates in background
    clock += WEATHER_CACHE_TTL_MS + 1_000;
    const third = await getBrusselsWeather({ fetchFn: mockFetch, nowFn: () => clock });
    assert.equal(third.source, "stale-cache");
    assert.equal(third.stale, true);

    // Allow microtask background revalidation to finish
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchCalls, 2);
    const status = getWeatherCacheStatus(clock);
    assert.equal(status.warm, true);
    assert.equal(status.stale, false);
  });

  it("returns deterministic fallback on cold-cache Open-Meteo failure", async () => {
    const failingFetch = (async () => {
      throw new Error("Simulated network outage");
    }) as typeof fetch;

    const fixedNow = Date.UTC(2026, 6, 28, 12, 0, 0);
    const a = await getBrusselsWeather({ fetchFn: failingFetch, nowFn: () => fixedNow });
    const b = buildDeterministicFallbackWeather(fixedNow);

    assert.equal(a.source, "fallback");
    assert.equal(a.stale, true);
    assert.equal(a.hourly.length, 24);
    assert.equal(a.temperature, b.temperature);
    assert.equal(a.rideabilityScore, b.rideabilityScore);
    assert.ok(a.bestRideWindow);
  });

  it("treats null, empty string, boolean, and NaN Open-Meteo fields as missing rather than 0", () => {
    const report = parseOpenMeteoResponse(
      {
        current: {
          time: "2026-07-28T14:00",
          temperature_2m: null,
          apparent_temperature: "",
          relative_humidity_2m: "   ",
          wind_speed_10m: false,
          wind_gusts_10m: NaN,
          rain: null,
          precipitation: Infinity,
          cloud_cover: null,
          weather_code: null,
        },
        hourly: {
          time: ["2026-07-28T14:00", null as unknown as string, "2026-07-28T15:00"],
          temperature_2m: [null, 20, NaN],
          precipitation_probability: [null, 0, ""],
        },
      },
      "live",
      false
    );

    assert.equal(report.temperature, 18.5);
    assert.equal(report.apparentTemperature, 18.5);
    assert.equal(report.humidity, 55);
    assert.equal(report.windSpeed, 11.0);
    assert.equal(report.cloudCover, 25);
    assert.equal(report.weatherCode, 1);
    assert.equal(report.rain, 0);
    assert.equal(report.precipitation, 0);
    assert.equal(Number.isFinite(report.rideabilityScore), true);
    assert.equal(report.hourly.length, 2);
  });

  it("guards direct computeRideabilityScore and computeBestRideWindow against NaN/Infinity", () => {
    const score = computeRideabilityScore({
      temperature: NaN,
      precipitation: Infinity,
      precipitationProbability: NaN,
      windSpeed: NaN,
      windGusts: Infinity,
      weatherCode: NaN,
    });
    assert.equal(Number.isFinite(score.score), true);
    assert.ok(score.score >= 0 && score.score <= 100);

    const best = computeBestRideWindow([
      makeHourlyPoint(10, { rideabilityScore: NaN, temperature: NaN, precipitationProbability: NaN, windGusts: Infinity }),
      makeHourlyPoint(11, { rideabilityScore: 88, temperature: 19, precipitationProbability: 5, windGusts: 12 }),
      makeHourlyPoint(12, { rideabilityScore: 92, temperature: 20, precipitationProbability: 5, windGusts: 14 }),
    ]);
    assert.ok(best);
    assert.equal(best.startLabel, "11:00");
    assert.equal(best.endLabel, "13:00");
    assert.equal(Number.isFinite(best.score), true);
    assert.equal(Number.isFinite(best.avgTemperature), true);
  });

  it("does not cache non-object or array HTTP 200 Open-Meteo payloads as live data", async () => {
    const arrayFetch = (async () =>
      new Response(JSON.stringify(["bad", "payload"]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    const report = await getBrusselsWeather({ fetchFn: arrayFetch, forceRefresh: true });
    assert.equal(report.source, "fallback");
    assert.equal(getWeatherCacheStatus().warm, false);
  });
});
