import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  neutralizeCsvFormula,
  escapeCsvField,
  getSeasonalMultiplier,
  calculateEcologicalImpact,
  classifySurgeStatus,
} from "../src/services/corridorIntelligence.ts";
import {
  computeRideabilityScore,
  getRideabilityTier,
  buildDeterministicFallbackWeather,
} from "../src/services/weatherEngine.ts";

describe("[BFBS-SINGLE-UTIL-R33] Offline TS edge tests for corridor intelligence and weather engine helpers", () => {
  it("neutralizeCsvFormula prevents formula injection and handles diverse inputs safely", () => {
    assert.equal(neutralizeCsvFormula("=SUM(A1:A10)"), "'=SUM(A1:A10)");
    assert.equal(neutralizeCsvFormula("+12345"), "'+12345");
    assert.equal(neutralizeCsvFormula("-12345"), "'-12345");
    assert.equal(neutralizeCsvFormula("@cmd"), "'@cmd");
    assert.equal(neutralizeCsvFormula("\t=cmd"), "'\t=cmd");
    assert.equal(neutralizeCsvFormula("\n+foo"), "'\n+foo");
    assert.equal(neutralizeCsvFormula("Normal Station Name"), "Normal Station Name");
    assert.equal(neutralizeCsvFormula(""), "");
    assert.equal(neutralizeCsvFormula(null as any), "");
    assert.equal(neutralizeCsvFormula(undefined as any), "");
    assert.equal(neutralizeCsvFormula(123 as any), "123");
  });

  it("escapeCsvField correctly quotes and escapes fields containing special CSV characters", () => {
    assert.equal(escapeCsvField("hello"), "hello");
    assert.equal(escapeCsvField("hello, world"), "\"hello, world\"");
    assert.equal(escapeCsvField("hello \"world\""), "\"hello \"\"world\"\"\"");
    assert.equal(escapeCsvField("line1\nline2"), "\"line1\nline2\"");
    assert.equal(escapeCsvField(12345), "12345");
    assert.equal(escapeCsvField(null as any), "");
  });

  it("getSeasonalMultiplier returns correct multipliers for valid months and graceful fallbacks for invalid indices", () => {
    assert.equal(getSeasonalMultiplier(0), 0.72); // Jan
    assert.equal(getSeasonalMultiplier(5), 1.18); // Jun
    assert.equal(getSeasonalMultiplier(11), 0.76); // Dec
    // Month 12 wraps to 0 (Jan) due to modulo arithmetic
    assert.equal(getSeasonalMultiplier(12), 0.72);
    assert.equal(getSeasonalMultiplier(NaN), 1.0);
  });

  it("calculateEcologicalImpact handles negative, zero, and huge bicycle passage counts robustly", () => {
    const zeroImpact = calculateEcologicalImpact(-500);
    assert.equal(zeroImpact.totalPassages, 0);
    assert.equal(zeroImpact.co2AvoidedKg, 0);
    assert.equal(zeroImpact.estimatedKmCycled, 0);
    assert.equal(zeroImpact.carCommutesAvoided, 0);

    const normalImpact = calculateEcologicalImpact(1000);
    assert.equal(normalImpact.totalPassages, 1000);
    assert.ok(normalImpact.co2AvoidedKg > 0);
    assert.ok(normalImpact.estimatedKmCycled > 0);
    assert.ok(normalImpact.carCommutesAvoided > 0);

    const hugeImpact = calculateEcologicalImpact(1e12);
    assert.equal(hugeImpact.totalPassages, 1e12);
    assert.ok(Number.isFinite(hugeImpact.co2AvoidedKg));
  });

  it("classifySurgeStatus accurately handles threshold boundaries", () => {
    assert.equal(classifySurgeStatus(50), "surge");
    assert.equal(classifySurgeStatus(25), "surge");
    assert.equal(classifySurgeStatus(24.9), "elevated");
    assert.equal(classifySurgeStatus(10), "elevated");
    assert.equal(classifySurgeStatus(9.9), "normal");
    assert.equal(classifySurgeStatus(0), "normal");
    assert.equal(classifySurgeStatus(-19.9), "normal");
    assert.equal(classifySurgeStatus(-20), "quiet");
    assert.equal(classifySurgeStatus(-50), "quiet");
  });

  it("computeRideabilityScore and getRideabilityTier handle extreme bounds and invalid inputs", () => {
    // Extreme low temperature
    const lowTemp = computeRideabilityScore({
      temperature: -100,
      precipitation: 0,
      windSpeed: 5,
    });
    assert.ok(lowTemp.score >= 0 && lowTemp.score <= 100);
    assert.equal(typeof lowTemp.tier, "string");

    // Extreme high temperature & wind
    const extreme = computeRideabilityScore({
      temperature: 75,
      precipitation: 50,
      windSpeed: 200,
      windGusts: 300,
      weatherCode: 99,
      isDay: false,
    });
    assert.equal(extreme.score, 0);
    assert.equal(extreme.tier, "Challenging");

    assert.equal(getRideabilityTier(100), "Optimal");
    assert.equal(getRideabilityTier(75), "Good");
    assert.equal(getRideabilityTier(50), "Breezy/Damp");
    assert.equal(getRideabilityTier(20), "Challenging");
  });

  it("buildDeterministicFallbackWeather generates valid structure without network", () => {
    const fallback = buildDeterministicFallbackWeather();
    assert.equal(fallback.city, "Brussels, Belgium");
    assert.equal(fallback.source, "fallback");
    assert.equal(fallback.stale, true);
    assert.ok(fallback.hourly.length >= 24);
    assert.ok(fallback.rideabilityScore >= 0 && fallback.rideabilityScore <= 100);
    assert.ok(fallback.gearTips.length > 0);
  });
});
