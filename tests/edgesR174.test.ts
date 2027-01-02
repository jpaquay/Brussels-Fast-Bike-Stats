import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

import { sanitizeNumber, sanitizeString, sanitizeArray } from "../src/utils/dataSanitizer";
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from "../src/utils/geoUtils";
import { truncateString, slugify, capitalizeFirst } from "../src/utils/stringUtils";
import type { StationMetadata, CorridorIntelligenceReport, AggregatedStatsResponse } from "../src/types";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "dummy-test-key-no-secrets-here";
process.env.ADMIN_API_TOKEN = "dummy-test-admin-token-12345";

const serverModule = await import("../server.ts");
const { app } = serverModule;

describe("[BFBS-HARDEN-R174] Offline tests: utils, types & server edge cases", () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  beforeEach(() => {
    process.env.NODE_ENV = "test";
  });

  afterEach(() => {
    process.env.NODE_ENV = "test";
  });

  it("1. src/utils/dataSanitizer edge cases & type safety", () => {
    // Number sanitizer
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber("1,234.56"), 1234.56);
    assert.equal(sanitizeNumber(NaN, 100), 100);
    assert.equal(sanitizeNumber(Infinity, 50), 50);
    assert.equal(sanitizeNumber("not-a-number", 7), 7);
    assert.equal(sanitizeNumber(null, 99), 99);
    assert.equal(sanitizeNumber(undefined, 0), 0);

    // String sanitizer
    assert.equal(sanitizeString("  Brussel  "), "Brussel");
    assert.equal(sanitizeString(12345), "12345");
    assert.equal(sanitizeString(null, "fallback"), "fallback");
    assert.equal(sanitizeString(undefined, "default"), "default");
    assert.equal(sanitizeString({}, "empty"), "empty");

    // Array sanitizer
    assert.deepEqual(sanitizeArray([1, 2, 3]), [1, 2, 3]);
    assert.deepEqual(sanitizeArray("not-an-array"), []);
    const isNumber = (x: unknown): x is number => typeof x === "number";
    assert.deepEqual(sanitizeArray([1, "two", 3], isNumber), [1, 3]);
  });

  it("2. src/utils/geoUtils & coordinate edge cases", () => {
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(NaN), 0);
    assert.equal(toRadians("invalid" as any), 0);

    // Haversine distance
    const c1 = { lat: 50.8503, lng: 4.3517 };
    const c2 = { lat: 50.8466, lng: 4.3528 };
    const dist = calculateDistanceKm(c1, c2);
    assert.ok(dist > 0 && dist < 10);

    // Invalid coordinates
    assert.equal(calculateDistanceKm(null as any, c2), 0);
    assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4.0 }), 0);

    // Brussels bounds
    assert.equal(isWithinBrusselsBounds(c1), true);
    assert.equal(isWithinBrusselsBounds({ lat: 48.8566, lng: 2.3522 }), false); // Paris
    assert.equal(isWithinBrusselsBounds(null as any), false);
    assert.equal(isWithinBrusselsBounds({ lat: NaN, lng: 4.3517 }), false);

    // Distance from center
    const centerDist = distanceFromBrusselsCenterKm(c1);
    assert.ok(centerDist >= 0);
  });

  it("3. src/utils/stringUtils edge cases", () => {
    assert.equal(truncateString("Hello Brussels", 8), "Hello...");
    assert.equal(truncateString("Short", 20), "Short");
    assert.equal(truncateString(null as any, 10), "");

    assert.equal(slugify("Vélo Bruxelles — Grand-Place!"), "velo-bruxelles-grand-place");
    assert.equal(slugify(12345 as any), "");

    assert.equal(capitalizeFirst("brussels"), "Brussels");
    assert.equal(capitalizeFirst(""), "");
    assert.equal(capitalizeFirst(null as any), "");
  });

  it("4. src/types type definitions check", () => {
    const meta: StationMetadata = {
      id: "CB1142",
      shortLabel: "Loi",
      street: "Rue de la Loi",
      caption: "Test counter",
      photo: "https://example.com/photo.jpg",
      postalCode: "1000",
      commune: "Bruxelles",
      district: "Pentagon",
      corridor: "eu-quarter",
      coordinates: { lat: 50.84, lng: 4.38 },
      avgSpeedKmh: 15,
      speedAvgLabel: "15 km/h",
      peakHourBikes: 500,
      peakHourTime: "08:00",
      peakHourLabel: "08:00 - 09:00",
      peakDayBikes: 5000,
      peakDayLabel: "Tuesday",
    };
    assert.equal(meta.id, "CB1142");
    assert.equal(meta.corridor, "eu-quarter");
  });

  it("5. server.ts malformed JSON payload rejection (400 Bad Request)", async () => {
    const res = await fetch(`${baseUrl}/api/gracq/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{ malformed json...",
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.equal(data.error, "Bad Request");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  });

  it("6. server.ts oversized payload rejection (413 Payload Too Large)", async () => {
    const hugeBody = JSON.stringify({ message: "x".repeat(35 * 1024) });
    const res = await fetch(`${baseUrl}/api/gracq/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: hugeBody,
    });
    assert.equal(res.status, 413);
    const data = await res.json();
    assert.equal(data.error, "Payload Too Large");
    assert.equal(res.headers.get("cache-control"), "no-store");
  });

  it("7. server.ts method allow-list restriction (405 Method Not Allowed)", async () => {
    const res = await fetch(`${baseUrl}/api/healthz`, {
      method: "PUT",
    });
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("allow"), "GET, HEAD, POST, OPTIONS");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
  });

  it("8. server.ts security headers on successful & error responses", async () => {
    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.ok(res.headers.get("content-security-policy")?.includes("default-src 'self'"));
  });
});
