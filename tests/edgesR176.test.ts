import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { STATIONS, CORRIDOR_MAP, BRUSSELS_BOUNDS, BRUSSELS_CENTER } from "../src/data/stations";
import { COUNTER_PHOTOS } from "../src/data/counterPhotos";
import { openApiSpec } from "../src/data/swaggerDocs";

import { formatAxisTick, formatPercentAxisTick, computeSafeAxisUpperBound } from "../src/services/chartAxis";
import { ALLOWED_GA4_EVENT_SET, ALLOWED_GA4_PARAM_SET } from "../src/services/analytics";
import { computeStationMomentum, calculateEcologicalImpact, classifySurgeStatus, getSeasonalMultiplier } from "../src/services/corridorIntelligence";
import { sanitizeHistoryRecords, sanitizeDateRange, isQuotaError } from "../src/services/historyStorage";
import { computeRideabilityScore, getRideabilityTier, computeCyclistGearTips } from "../src/services/weatherEngine";
import { sanitizeNumber, sanitizeString, sanitizeArray } from "../src/utils/dataSanitizer";
import { isWithinBrusselsBounds, calculateDistanceKm, distanceFromBrusselsCenterKm } from "../src/utils/geoUtils";
import { truncateString, slugify, capitalizeFirst } from "../src/utils/stringUtils";

process.env.SKIP_STANDALONE_START = "1";

describe("[BFBS-HARDEN-R176] Offline tests: data, pages & services edge cases", () => {
  it("1. src/data stations sorting, filtering & geographic boundary edge cases", () => {
    assert.ok(Array.isArray(STATIONS));
    assert.ok(STATIONS.length > 0);

    const sortedByPeak = [...STATIONS].sort((a, b) => b.peakHourBikes - a.peakHourBikes);
    assert.ok(sortedByPeak[0].peakHourBikes >= sortedByPeak[sortedByPeak.length - 1].peakHourBikes);

    const pentagonStations = STATIONS.filter(s => s.corridor === 'pentagon');
    assert.ok(pentagonStations.length > 0);
    for (const st of pentagonStations) {
      assert.equal(st.corridor, 'pentagon');
      assert.ok(isWithinBrusselsBounds(st.coordinates));
    }

    const searchMatch = STATIONS.filter(s => s.id.includes('CB') || s.street.toLowerCase().includes('avenue'));
    assert.ok(searchMatch.length > 0);

    assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
    assert.ok(BRUSSELS_BOUNDS.minLng < BRUSSELS_BOUNDS.maxLng);
    assert.equal(isWithinBrusselsBounds(BRUSSELS_CENTER), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
  });

  it("2. src/data counterPhotos and OpenAPI spec completeness", () => {
    assert.ok(COUNTER_PHOTOS["CB1101"]);
    assert.equal(COUNTER_PHOTOS["CB1101"].district, "Brussels-City");

    assert.ok(openApiSpec);
    assert.equal(openApiSpec.openapi, "3.0.0");
    assert.ok(openApiSpec.paths["/api/bike-data"] || openApiSpec.paths["/bike/api/counts/"]);
  });

  it("3. src/services chartAxis edge cases (zero, NaN, Infinity, bounds)", () => {
    assert.equal(formatAxisTick(0), "0");
    assert.equal(formatAxisTick(null), "0");
    assert.equal(formatAxisTick(undefined), "0");
    assert.equal(formatAxisTick(NaN), "0");
    assert.equal(formatAxisTick(Infinity), "0");
    assert.equal(formatAxisTick(-1500), "-1.5k");
    assert.equal(formatAxisTick(2500000), "2.5M");

    assert.equal(formatPercentAxisTick(50), "50%");
    assert.equal(formatPercentAxisTick(100), "100%");
    assert.equal(formatPercentAxisTick(null), "0%");

    const upperBound = computeSafeAxisUpperBound([10, 50, 100, NaN, Infinity]);
    assert.ok(upperBound >= 100);

    const emptyUpperBound = computeSafeAxisUpperBound([]);
    assert.ok(emptyUpperBound > 0);
  });

  it("4. src/services analytics event/param set integrity", () => {
    assert.ok(ALLOWED_GA4_EVENT_SET.has("tab_switch"));
    assert.ok(ALLOWED_GA4_EVENT_SET.has("station_open"));
    assert.equal(ALLOWED_GA4_EVENT_SET.has("unsupported_event_xyz"), false);

    assert.ok(ALLOWED_GA4_PARAM_SET.has("ui_lang"));
    assert.ok(ALLOWED_GA4_PARAM_SET.has("station_id"));
    assert.equal(ALLOWED_GA4_PARAM_SET.has("unsupported_param_xyz"), false);
  });

  it("5. src/services corridorIntelligence edge cases", () => {
    const momentumNull = computeStationMomentum(STATIONS[0], null);
    assert.equal(momentumNull.liveDayCount, 0);

    const ecoNeg = calculateEcologicalImpact(-1000);
    assert.equal(ecoNeg.totalPassages, 0);

    const surgeHigh = classifySurgeStatus(35); // >= SURGE_THRESHOLD_PCT (25)
    assert.equal(surgeHigh, "surge");

    const surgeNormal = classifySurgeStatus(1.1);
    assert.equal(surgeNormal, "normal");

    const multiplierJan = getSeasonalMultiplier(0); // January
    const multiplierJun = getSeasonalMultiplier(5); // June
    assert.ok(multiplierJun > multiplierJan);
  });

  it("6. src/services historyStorage sanitization & quota handling", () => {
    const sanitized = sanitizeHistoryRecords({ "CB1101": [120, 145, 160] }, "CB1101");
    assert.equal(Object.keys(sanitized).length, 1);

    const corruptSanitized = sanitizeHistoryRecords({ invalid: true }, "CB1101");
    assert.equal(Object.keys(corruptSanitized).length, 0);

    const range = sanitizeDateRange("20260701", "20260728");
    assert.equal(range.startDate, "20260701");
    assert.equal(range.endDate, "20260728");

    const quotaErr = Object.assign(new Error("Quota Exceeded"), { name: "QuotaExceededError" });
    assert.equal(isQuotaError(quotaErr), true);
    assert.equal(isQuotaError(new Error("NetworkError")), false);
  });

  it("7. src/services weatherEngine scoring & tier edge cases", () => {
    const scoreOptimal = computeRideabilityScore({
      temperature: 20,
      precipitation: 0,
      precipitationProbability: 0,
      windSpeed: 5,
      windGusts: 10,
      weatherCode: 1,
      isDay: true,
    });
    assert.equal(scoreOptimal.tier, "Optimal");

    const tierBad = getRideabilityTier(15);
    assert.equal(tierBad, "Challenging");

    const gearTips = computeCyclistGearTips({
      temperature: 2,
      apparentTemperature: 0,
      rain: 4.5,
      precipitation: 4.5,
      windSpeed: 35,
      windGusts: 55,
      cloudCover: 90,
      weatherCode: 65,
      isDay: false,
    }, []);
    assert.ok(Array.isArray(gearTips));
    assert.ok(gearTips.length > 0);
  });

  it("8. Utilities (sanitizer, geo, string) robustness & edge cases", () => {
    assert.equal(sanitizeNumber("1,234.56"), 1234.56);
    assert.equal(sanitizeNumber(NaN, 42), 42);
    assert.equal(sanitizeString("  hello  "), "hello");
    assert.equal(sanitizeString(null, "fallback"), "fallback");
    assert.deepEqual(sanitizeArray([1, 2]), [1, 2]);
    assert.deepEqual(sanitizeArray("not-array"), []);

    assert.equal(truncateString("Brussels Fast Bike Stats", 10), "Brussel...");
    assert.equal(slugify("Vélo Bruxelles 2025!"), "velo-bruxelles-2025");
    assert.equal(capitalizeFirst("brussels"), "Brussels");

    const dist = calculateDistanceKm({ lat: 50.85, lng: 4.35 }, { lat: 50.84, lng: 4.36 });
    assert.ok(dist >= 0);

    const distCenter = distanceFromBrusselsCenterKm({ lat: 50.85, lng: 4.35 });
    assert.ok(distCenter >= 0);
  });
});
