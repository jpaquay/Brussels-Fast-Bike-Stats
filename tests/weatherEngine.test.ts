import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  computeRideabilityScore,
  computeBestRideWindow,
  computeCyclistGearTips,
  parseOpenMeteoResponse,
  buildDeterministicFallbackWeather,
  getBrusselsWeather,
  getCachedWeatherSnapshot,
  getRideabilityTier,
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

  it("maps exact tier boundaries and applies heat, black-ice, fog, snow, and night penalties", () => {
    assert.equal(getRideabilityTier(100), "Optimal");
    assert.equal(getRideabilityTier(80), "Optimal");
    assert.equal(getRideabilityTier(79), "Good");
    assert.equal(getRideabilityTier(60), "Good");
    assert.equal(getRideabilityTier(59), "Breezy/Damp");
    assert.equal(getRideabilityTier(40), "Breezy/Damp");
    assert.equal(getRideabilityTier(39), "Challenging");
    assert.equal(getRideabilityTier(0), "Challenging");

    const dayClear = computeRideabilityScore({ temperature: 20, precipitation: 0, windSpeed: 5, isDay: true });
    const nightClear = computeRideabilityScore({ temperature: 20, precipitation: 0, windSpeed: 5, isDay: false });
    assert.equal(dayClear.score - nightClear.score, 5);

    const fog = computeRideabilityScore({ temperature: 20, precipitation: 0, windSpeed: 5, weatherCode: 45, isDay: true });
    assert.equal(fog.score, 88);

    const snow = computeRideabilityScore({ temperature: 1, precipitation: 0, windSpeed: 5, weatherCode: 71, isDay: true });
    // Cold (11 * 2.2 = 24.2 + 8 black ice -> capped at 30? no, 24.2+8=32.2) + snow 30
    assert.ok(snow.score < 45);

    const extremeHeat = computeRideabilityScore({ temperature: 38, precipitation: 0, windSpeed: 5, isDay: true });
    assert.equal(extremeHeat.score, 65); // capped heat penalty 35

    const precipProbDry = computeRideabilityScore({
      temperature: 20,
      precipitation: 0,
      precipitationProbability: 100,
      windSpeed: 5,
      isDay: true,
    });
    assert.equal(precipProbDry.score, 82); // -18 penalty

    const precipProbWet = computeRideabilityScore({
      temperature: 20,
      precipitation: 0.4,
      precipitationProbability: 100,
      windSpeed: 5,
      isDay: true,
    });
    assert.equal(precipProbWet.score, 88); // active rain >0.2 skips extra prob penalty, -12 only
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
    assert.equal(computeBestRideWindow(null as unknown as HourlyForecastPoint[]), null);
    const single = computeBestRideWindow([makeHourlyPoint(15)]);
    assert.ok(single);
    assert.equal(single.startLabel, "15:00");
    assert.equal(single.endLabel, "17:00");
  });

  it("filters past hours relative to currentTimeIso and rolls over midnight cleanly", () => {
    const hourly: HourlyForecastPoint[] = [
      // Past morning window is optimal, but before currentTimeIso
      makeHourlyPoint(8, { temperature: 20, precipitation: 0, precipitationProbability: 0, windGusts: 10 }),
      makeHourlyPoint(9, { temperature: 20, precipitation: 0, precipitationProbability: 0, windGusts: 10 }),
      makeHourlyPoint(22, { temperature: 16, precipitation: 0, precipitationProbability: 10, windGusts: 14, isDay: false }),
      makeHourlyPoint(23, { temperature: 15, precipitation: 0, precipitationProbability: 10, windGusts: 14, isDay: false }),
    ];
    const best = computeBestRideWindow(hourly, "2026-07-28T22:15");
    assert.ok(best);
    assert.equal(best.startLabel, "22:00");
    assert.equal(best.endLabel, "00:00");
    assert.equal(best.endTime, "2026-07-29T00:00");

    // Non-ISO time falls back gracefully without throwing
    const nonIso = computeBestRideWindow([{ ...makeHourlyPoint(10), time: "noon" }]);
    assert.ok(nonIso);
    assert.equal(nonIso.startLabel, "noon");
    assert.equal(nonIso.endLabel, "noon");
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

  it("advises thermal gloves below 10C and inspects only the next 6 forecast hours", () => {
    const baseCurrent = {
      temperature: 6,
      apparentTemperature: 4,
      rain: 0,
      precipitation: 0,
      windSpeed: 8,
      windGusts: 12,
      cloudCover: 20,
      weatherCode: 1,
      isDay: true,
    };
    const farStormHourly = Array.from({ length: 8 }, (_, idx) =>
      makeHourlyPoint(10 + idx, {
        precipitationProbability: idx >= 6 ? 95 : 5,
        windGusts: idx >= 6 ? 60 : 12,
      })
    );
    const coldTips = computeCyclistGearTips(baseCurrent, farStormHourly);
    assert.ok(coldTips.some((t) => /windproof gloves/i.test(t)));
    assert.equal(coldTips.some((t) => /rain shell/i.test(t)), false);
    assert.equal(coldTips.some((t) => /Canal crosswind/i.test(t)), false);

    // Near-term (index 3) storm triggers rain shell & crosswind even when dry right now
    const nearStormHourly = [
      makeHourlyPoint(10),
      makeHourlyPoint(11),
      makeHourlyPoint(12),
      makeHourlyPoint(13, { precipitationProbability: 50, windGusts: 45 }),
    ];
    const warmTips = computeCyclistGearTips({ ...baseCurrent, temperature: 16, cloudCover: 80 }, nearStormHourly);
    assert.ok(warmTips.some((t) => /rain shell/i.test(t)));
    assert.ok(warmTips.some((t) => /Canal crosswind/i.test(t)));
    assert.ok(warmTips.some((t) => /bike lights/i.test(t)));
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
    assert.equal(getCachedWeatherSnapshot(), null);
  });

  it("covers all weather condition labels and handles missing raw payloads safely", () => {
    const empty = parseOpenMeteoResponse(null);
    assert.equal(empty.city, "Brussels, Belgium");
    assert.equal(empty.hourly.length, 0);
    assert.equal(empty.bestRideWindow, null);

    const cases: Array<{ cur: Record<string, unknown>; expected: string }> = [
      { cur: { weather_code: 95, temperature_2m: 20, rain: 2 }, expected: "Thunderstorm Warning" },
      { cur: { weather_code: 71, temperature_2m: 0, rain: 0 }, expected: "Snow / Icy Tracks" },
      { cur: { weather_code: 61, temperature_2m: 15, rain: 1.5 }, expected: "Rainy / Wet Tracks" },
      { cur: { weather_code: 2, temperature_2m: 15, rain: 0, wind_gusts_10m: 50 }, expected: "Strong Crosswinds" },
      { cur: { weather_code: 45, temperature_2m: 15, rain: 0, wind_gusts_10m: 10 }, expected: "Foggy / Low Visibility" },
      { cur: { weather_code: 51, temperature_2m: 15, rain: 0.2, wind_gusts_10m: 10 }, expected: "Light Rain / Drizzle" },
      { cur: { weather_code: 0, temperature_2m: 39, rain: 0, wind_gusts_10m: 10 }, expected: "Extreme Heatwave (>37°C)" },
      { cur: { weather_code: 0, temperature_2m: 30, rain: 0, wind_gusts_10m: 10 }, expected: "Hot & Clear Sky" },
      { cur: { weather_code: 3, temperature_2m: 5, rain: 0, wind_gusts_10m: 10, cloud_cover: 90 }, expected: "Chilly & Overcast" },
      { cur: { weather_code: 1, temperature_2m: 5, rain: 0, wind_gusts_10m: 10, cloud_cover: 10 }, expected: "Chilly & Dry" },
      { cur: { weather_code: 1, temperature_2m: 18, rain: 0, wind_gusts_10m: 36, cloud_cover: 20 }, expected: "Breezy" },
      { cur: { weather_code: 2, temperature_2m: 18, rain: 0, wind_gusts_10m: 10, cloud_cover: 50 }, expected: "Partly Cloudy" },
      { cur: { weather_code: 0, temperature_2m: 18, rain: 0, wind_gusts_10m: 10, cloud_cover: 10, is_day: 0 }, expected: "Clear Night" },
      { cur: { weather_code: 0, temperature_2m: 18, rain: 0, wind_gusts_10m: 10, cloud_cover: 10, is_day: 1 }, expected: "Sunny & Clear" },
    ];
    for (const { cur, expected } of cases) {
      assert.equal(parseOpenMeteoResponse({ current: cur }).condition, expected);
    }

    // Hourly forecast capped at 24 points
    const times = Array.from({ length: 30 }, (_, i) => `2026-07-28T${String(i % 24).padStart(2, "0")}:00`);
    const capped = parseOpenMeteoResponse({ current: { temperature_2m: 18 }, hourly: { time: times } });
    assert.equal(capped.hourly.length, 24);
  });

  it("falls back to stale-cache on forceRefresh HTTP 500 and deduplicates concurrent SWR refreshes", async () => {
    let clock = 1_700_000_000_000;
    let fetchCalls = 0;
    const okFetch = (async () => {
      fetchCalls++;
      return new Response(
        JSON.stringify({ current: { temperature_2m: 19, weather_code: 1, is_day: 1 } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const first = await getBrusselsWeather({ fetchFn: okFetch, nowFn: () => clock });
    assert.equal(first.source, "live");
    assert.equal(getCachedWeatherSnapshot()?.temperature, 19);

    // HTTP 500 on forceRefresh preserves warm cache as stale-cache rather than offline fallback
    const http500Fetch = (async () => new Response("err", { status: 500 })) as typeof fetch;
    const forced = await getBrusselsWeather({ fetchFn: http500Fetch, nowFn: () => clock, forceRefresh: true });
    assert.equal(forced.source, "stale-cache");
    assert.equal(forced.stale, true);
    assert.equal(forced.temperature, 19);

    // Cold-cache HTTP 500 returns fallback
    resetWeatherCache();
    const cold500 = await getBrusselsWeather({ fetchFn: http500Fetch, nowFn: () => clock });
    assert.equal(cold500.source, "fallback");

    // Populate cache, advance past TTL, fire two concurrent calls -> single background fetch
    fetchCalls = 0;
    let resolveDelayed!: (value: Response) => void;
    const delayedFetch = (async () => {
      fetchCalls++;
      if (fetchCalls === 1) {
        return new Response(JSON.stringify({ current: { temperature_2m: 21 } }), { status: 200 });
      }
      return await new Promise<Response>((resolve) => {
        resolveDelayed = resolve;
      });
    }) as typeof fetch;

    await getBrusselsWeather({ fetchFn: delayedFetch, nowFn: () => clock });
    clock += WEATHER_CACHE_TTL_MS + 500;
    const swr1 = await getBrusselsWeather({ fetchFn: delayedFetch, nowFn: () => clock });
    const swr2 = await getBrusselsWeather({ fetchFn: delayedFetch, nowFn: () => clock });
    assert.equal(swr1.source, "stale-cache");
    assert.equal(swr2.source, "stale-cache");
    assert.equal(fetchCalls, 2); // Deduplicated!
    resolveDelayed(new Response(JSON.stringify({ current: { temperature_2m: 22 } }), { status: 200 }));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getCachedWeatherSnapshot()?.temperature, 22);
  });
});
