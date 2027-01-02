import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  translate,
  normalizeLang,
  localizeCorridorForLang,
  localizeCommuneForLang,
  localizeWeatherConditionForLang,
  localizeGearTipForLang,
  localizeMomentumForLang,
  localizeDayShortForLang,
  localizeMonthFullForLang,
} from "../src/i18n/translations.ts";
import {
  getStationById,
  isValidCounterId,
  getStationsByCorridor,
  STATION_MAP,
  VALID_COUNTERS,
} from "../src/data/stations.ts";
import { COUNTER_PHOTOS } from "../src/data/counterPhotos.ts";
import { openApiSpec } from "../src/data/swaggerDocs.ts";
import {
  sanitizeNumber,
  sanitizeString,
  sanitizeArray,
} from "../src/utils/dataSanitizer.ts";
import {
  calculateDistanceKm,
  isWithinBrusselsBounds,
  distanceFromBrusselsCenterKm,
  toRadians,
} from "../src/utils/geoUtils.ts";
import {
  truncateString,
  slugify,
  capitalizeFirst,
} from "../src/utils/stringUtils.ts";

describe("[BFBS-HARDEN-R154] Offline edge cases for i18n, data, and utils", () => {
  it("i18n translation and localization edge cases", () => {
    // translate with unknown key, invalid language, prototype key, and variables
    assert.equal(translate("en", "non_existent_key_12345" as any), "non_existent_key_12345");
    assert.equal(translate("invalid_lang" as any, "appTitle"), translate("en", "appTitle"));
    assert.equal(normalizeLang("fr"), "fr");
    assert.equal(normalizeLang("nl"), "nl");
    assert.equal(normalizeLang("en"), "en");
    assert.equal(normalizeLang("es" as any), "en"); // fallback
    assert.equal(normalizeLang(null as any), "en");
    assert.equal(normalizeLang({} as any), "en");

    // corridor, commune, weather, gear tip, momentum localization fallbacks
    assert.equal(typeof localizeCorridorForLang("en", "eu-quarter"), "string");
    assert.equal(localizeCorridorForLang("en", "unknown_corridor" as any), "unknown_corridor");
    assert.equal(typeof localizeCommuneForLang("fr", "Brussels"), "string");
    assert.equal(localizeCommuneForLang("fr", "UnknownCommune"), "UnknownCommune");
    assert.equal(typeof localizeWeatherConditionForLang("nl", "Sunny & Clear"), "string");
    assert.equal(localizeWeatherConditionForLang("nl", "NonExistentCondition"), "NonExistentCondition");
    assert.equal(typeof localizeGearTipForLang("en", "Rain gear"), "string");
    assert.equal(localizeGearTipForLang("en", "NonExistentTip"), "NonExistentTip");
    assert.equal(typeof localizeMomentumForLang("en", "surge"), "string");
    assert.equal(localizeMomentumForLang("en", "unknown_momentum" as any), "STEADY");
    assert.equal(typeof localizeDayShortForLang("fr", "Mon"), "string");
    assert.equal(localizeDayShortForLang("fr", "UnknownDay"), "UnknownDay");
    assert.equal(typeof localizeMonthFullForLang("nl", 0), "string");
    assert.equal(localizeMonthFullForLang("nl", 99), "");
  });

  it("data stations and counter photos integrity and edge cases", () => {
    assert.ok(VALID_COUNTERS.size > 0);
    assert.ok(Object.keys(STATION_MAP).length > 0);
    assert.equal(isValidCounterId("CB1101"), true);
    assert.equal(isValidCounterId("INVALID_ID"), false);
    assert.equal(isValidCounterId("__proto__"), false);
    assert.equal(isValidCounterId("constructor"), false);

    const station = getStationById("CB1101");
    assert.ok(station);
    assert.equal(getStationById("NON_EXISTENT"), undefined);
    assert.equal(getStationById("__proto__" as any), undefined);

    const corridorStations = getStationsByCorridor("eu-quarter");
    assert.ok(Array.isArray(corridorStations));
    assert.equal(getStationsByCorridor("invalid_corridor" as any).length, 0);

    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
    assert.ok(openApiSpec);
    assert.equal(typeof openApiSpec.openapi, "string");
  });

  it("utils dataSanitizer edge cases", () => {
    assert.equal(sanitizeNumber(123), 123);
    assert.equal(sanitizeNumber("456.78"), 456.78);
    assert.equal(sanitizeNumber("1,234.56"), 1234.56);
    assert.equal(sanitizeNumber("invalid", 42), 42);
    assert.equal(sanitizeNumber(NaN, 10), 10);
    assert.equal(sanitizeNumber(Infinity, 10), 10);
    assert.equal(sanitizeNumber(null, 5), 5);

    assert.equal(sanitizeString("  hello world  "), "hello world");
    assert.equal(sanitizeString(123), "123");
    assert.equal(sanitizeString(null, "fallback"), "fallback");
    assert.equal(sanitizeString(undefined, "fallback"), "fallback");

    assert.equal(sanitizeArray([1, 2, 3]).length, 3);
    assert.equal(sanitizeArray("not an array").length, 0);
    assert.equal(sanitizeArray(null).length, 0);
    const filtered = sanitizeArray([1, "a", 2], (x): x is number => typeof x === "number");
    assert.deepEqual(filtered, [1, 2]);
  });

  it("utils geoUtils edge cases", () => {
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(NaN), 0);
    assert.equal(toRadians("invalid" as any), 0);

    const c1 = { lat: 50.8503, lng: 4.3517 };
    const c2 = { lat: 50.8466, lng: 4.3528 };
    const dist = calculateDistanceKm(c1, c2);
    assert.ok(dist > 0 && Number.isFinite(dist));

    // Edge cases for distance and bounds
    assert.equal(calculateDistanceKm(null as any, c2), 0);
    assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4.3 }), 0);
    assert.equal(isWithinBrusselsBounds(c1), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);

    const centerDist = distanceFromBrusselsCenterKm(c1);
    assert.ok(Number.isFinite(centerDist));
  });

  it("utils stringUtils edge cases", () => {
    assert.equal(truncateString("hello world", 8), "hello...");
    assert.equal(truncateString("short", 10), "short");
    assert.equal(truncateString(123 as any), "");
    assert.equal(truncateString(null as any), "");

    assert.equal(slugify("Brussels Fast Bike Stats!"), "brussels-fast-bike-stats");
    assert.equal(slugify("Élégant Café & Vélo"), "elegant-cafe-velo");
    assert.equal(slugify(123 as any), "");
    assert.equal(slugify(null as any), "");

    assert.equal(capitalizeFirst("hello"), "Hello");
    assert.equal(capitalizeFirst(""), "");
    assert.equal(capitalizeFirst(123 as any), "");
    assert.equal(capitalizeFirst(null as any), "");
  });
});
