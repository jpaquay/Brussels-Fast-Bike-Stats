import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { COUNTER_PHOTOS, type CounterPhotoInfo } from "../src/data/counterPhotos";

const LEAK_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: "localhost", pattern: /\blocalhost\b/i },
  { label: "IPv4 loopback (127.0.0.1)", pattern: /\b127\.0\.0\.1\b/ },
  { label: "IPv4 wildcard (0.0.0.0)", pattern: /\b0\.0\.0\.0\b/ },
  { label: "IPv6 loopback (::1)", pattern: /(?:^|[\s/:["'])::1(?:$|[\s/:["'])/ },
  { label: "RFC1918 192.168.x.x", pattern: /\b192\.168\.\d{1,3}\.\d{1,3}\b/ },
  { label: "RFC1918 10.x.x.x", pattern: /\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/ },
  { label: "RFC1918 172.16-31.x.x", pattern: /\b172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b/ },
  { label: ".local hostname", pattern: /\b[a-z0-9-]+\.local\b/i },
  { label: ".internal hostname", pattern: /\b[a-z0-9-]+\.internal\b/i },
  { label: ".home.arpa hostname", pattern: /\.home\.arpa\b/i },
  { label: "homelab keyword", pattern: /\bhomelab\b/i },
  { label: "Google API key prefix", pattern: /\bAIza[0-9A-Za-z_-]{10,}/ },
  { label: "sk- token prefix", pattern: /\bsk-[0-9A-Za-z_-]{10,}/ },
  { label: "GCP service account email", pattern: /iam\.gserviceaccount\.com/i },
  { label: "private key header", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

function checkNoLeaks(value: string, pointer: string): void {
  for (const { label, pattern } of LEAK_PATTERNS) {
    assert.equal(
      pattern.test(value),
      false,
      `Leak detected at ${pointer}: matches ${label} pattern (${value})`,
    );
  }
}

describe("src/data/counterPhotos.ts: Counter Photos dataset integrity, schema & leak guards", () => {
  it("exports a non-empty COUNTER_PHOTOS record dictionary", () => {
    assert.ok(COUNTER_PHOTOS, "COUNTER_PHOTOS must be defined");
    assert.equal(typeof COUNTER_PHOTOS, "object");
    assert.notEqual(Array.isArray(COUNTER_PHOTOS), true);

    const keys = Object.keys(COUNTER_PHOTOS);
    assert.ok(keys.length >= 5, "Should have at least 5 counter photo records");
  });

  it("contains valid and consistent structure for every counter photo entry", () => {
    const entries = Object.entries(COUNTER_PHOTOS);
    assert.ok(entries.length > 0);

    for (const [id, info] of entries) {
      assert.ok(id.trim().length > 0, `Counter ID must not be empty: ${id}`);
      assert.ok(info !== null && typeof info === "object", `Counter info for ${id} must be an object`);

      const typedInfo = info as CounterPhotoInfo;

      // photo property check
      assert.equal(typeof typedInfo.photo, "string", `${id}.photo must be string`);
      assert.ok(
        typedInfo.photo.startsWith("/images/counters/") && typedInfo.photo.endsWith(".webp"),
        `${id}.photo must be a webp image path under /images/counters/, got: ${typedInfo.photo}`,
      );
      checkNoLeaks(typedInfo.photo, `${id}.photo`);

      // caption property check
      assert.equal(typeof typedInfo.caption, "string", `${id}.caption must be string`);
      assert.ok(typedInfo.caption.trim().length > 3, `${id}.caption must be meaningful`);
      checkNoLeaks(typedInfo.caption, `${id}.caption`);

      // speedAvg property check
      assert.equal(typeof typedInfo.speedAvg, "string", `${id}.speedAvg must be string`);
      assert.match(
        typedInfo.speedAvg,
        /^\d+(\.\d+)?\s*km\/h$/,
        `${id}.speedAvg must match speed format (e.g. "18.4 km/h"), got: ${typedInfo.speedAvg}`,
      );
      checkNoLeaks(typedInfo.speedAvg, `${id}.speedAvg`);

      // peakHour property check
      assert.equal(typeof typedInfo.peakHour, "string", `${id}.peakHour must be string`);
      assert.ok(typedInfo.peakHour.length > 0, `${id}.peakHour must not be empty`);
      checkNoLeaks(typedInfo.peakHour, `${id}.peakHour`);

      // peakDay property check
      assert.equal(typeof typedInfo.peakDay, "string", `${id}.peakDay must be string`);
      assert.ok(typedInfo.peakDay.length > 0, `${id}.peakDay must not be empty`);
      checkNoLeaks(typedInfo.peakDay, `${id}.peakDay`);

      // district property check
      assert.equal(typeof typedInfo.district, "string", `${id}.district must be string`);
      assert.ok(typedInfo.district.trim().length > 0, `${id}.district must not be empty`);
      checkNoLeaks(typedInfo.district, `${id}.district`);

      // coordinates (lat, lng) check - Brussels bounding box approx
      assert.equal(typeof typedInfo.lat, "number", `${id}.lat must be number`);
      assert.equal(typeof typedInfo.lng, "number", `${id}.lng must be number`);
      assert.ok(
        typedInfo.lat >= 50.75 && typedInfo.lat <= 50.95,
        `${id}.lat (${typedInfo.lat}) must be within Brussels latitude range (50.75 - 50.95)`,
      );
      assert.ok(
        typedInfo.lng >= 4.25 && typedInfo.lng <= 4.50,
        `${id}.lng (${typedInfo.lng}) must be within Brussels longitude range (4.25 - 4.50)`,
      );
    }
  });

  it("includes core expected counter IDs in COUNTER_PHOTOS", () => {
    const expectedIds = ["CB1101", "CB1142", "CB2105", "CAT17", "CB1599"];
    for (const id of expectedIds) {
      assert.ok(id in COUNTER_PHOTOS, `COUNTER_PHOTOS should include expected counter ID ${id}`);
      const info = COUNTER_PHOTOS[id];
      assert.ok(info.caption.length > 0);
      assert.ok(info.lat > 0);
      assert.ok(info.lng > 0);
    }
  });

  it("supports deterministic query and aggregation helper assertions", () => {
    const allCounters = Object.values(COUNTER_PHOTOS);
    
    // Test district filtering helper logic
    const districts = new Set(allCounters.map((c) => c.district));
    assert.ok(districts.size >= 5, "Should have multiple distinct districts represented");

    // Test coordinate uniqueness or validity
    const coords = new Set(allCounters.map((c) => `${c.lat},${c.lng}`));
    assert.equal(coords.size, allCounters.length, "All counter coordinates should be unique");

    // Test speed average parsing / sorting
    const speeds = allCounters.map((c) => parseFloat(c.speedAvg));
    for (const speed of speeds) {
      assert.ok(!isNaN(speed), "Parsed speed should be a valid number");
      assert.ok(speed >= 10 && speed <= 30, `Speed ${speed} should be within realistic urban cycling range (10-30 km/h)`);
    }
  });
});
