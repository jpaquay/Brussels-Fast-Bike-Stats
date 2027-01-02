import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:net";
import httpNode from "node:http";
import type { AddressInfo } from "node:net";
import * as fs from "node:fs";
import * as path from "node:path";

import { sanitizeNumber, sanitizeString, sanitizeArray } from "../src/utils/dataSanitizer";
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from "../src/utils/geoUtils";
import { truncateString, slugify, capitalizeFirst } from "../src/utils/stringUtils";
import { SUPPORTED_LANGS, CORRIDOR_NAMES, MONTH_LABELS, DAY_SHORT_LABELS } from "../src/i18n/translations";
import type { StationMetadata, CorridorIntelligenceReport } from "../src/types";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "dummy-r175-key-no-secrets";
process.env.ADMIN_API_TOKEN = "dummy-r175-admin-token";

const serverModule = await import("../server.ts");
const { app } = serverModule;

describe("[BFBS-HARDEN-R175] Milestone offline hardening suite (server/API/PWA/i18n/a11y)", () => {
  let server: httpNode.Server;
  let baseUrl: string;

  before(async () => {
    server = httpNode.createServer(app);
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

  it("1. Zero secret prefix invariants across codebase and config", () => {
    const forbiddenPrefixes = ["AIzaSy", "ghp_", "sk-", "xoxb-", "github_pat_"];
    const checkFile = (filePath: string) => {
      if (!fs.existsSync(filePath)) return;
      const content = fs.readFileSync(filePath, "utf8");
      for (const prefix of forbiddenPrefixes) {
        assert.equal(
          content.includes(prefix),
          false,
          `File ${filePath} contains forbidden live secret prefix: ${prefix}`
        );
      }
    };

    checkFile("server.ts");
    checkFile("package.json");
    checkFile("src/utils/dataSanitizer.ts");
    checkFile("src/i18n/translations.ts");
  });

  it("2. Data sanitizer & robustness invariants", () => {
    assert.equal(sanitizeNumber(123), 123);
    assert.equal(sanitizeNumber("4,567.89"), 4567.89);
    assert.equal(sanitizeNumber(NaN, 50), 50);
    assert.equal(sanitizeNumber(undefined, 10), 10);

    assert.equal(sanitizeString("  Brussels Bike  "), "Brussels Bike");
    assert.equal(sanitizeString(999), "999");
    assert.equal(sanitizeString(null, "default"), "default");

    assert.deepEqual(sanitizeArray([1, 2, 3]), [1, 2, 3]);
    assert.deepEqual(sanitizeArray("invalid"), []);
  });

  it("3. Geo utils & coordinate boundaries", () => {
    const brusselsPoint = { lat: 50.8503, lng: 4.3517 };
    const parisPoint = { lat: 48.8566, lng: 2.3522 };

    assert.equal(isWithinBrusselsBounds(brusselsPoint), true);
    assert.equal(isWithinBrusselsBounds(parisPoint), false);
    assert.equal(isWithinBrusselsBounds({ lat: NaN, lng: 4.35 }), false);

    const dist = calculateDistanceKm(brusselsPoint, { lat: 50.84, lng: 4.36 });
    assert.ok(dist >= 0 && dist < 15);
    assert.equal(calculateDistanceKm(null as any, parisPoint), 0);
  });

  it("4. String utilities & formatting", () => {
    assert.equal(truncateString("Brussels Mobility Counter", 10), "Brussel...");
    assert.equal(truncateString("Short", 20), "Short");
    assert.equal(slugify("Vélo Bruxelles — Grand Place 2025!"), "velo-bruxelles-grand-place-2025");
    assert.equal(capitalizeFirst("brussels"), "Brussels");
    assert.equal(capitalizeFirst(""), "");
  });

  it("5. i18n & localization dictionary completeness", () => {
    assert.ok(SUPPORTED_LANGS.includes("en"));
    assert.ok(SUPPORTED_LANGS.includes("fr"));
    assert.ok(SUPPORTED_LANGS.includes("nl"));

    for (const lang of SUPPORTED_LANGS) {
      assert.ok(CORRIDOR_NAMES[lang]);
      assert.ok(CORRIDOR_NAMES[lang]["eu-quarter"]);
      assert.ok(MONTH_LABELS[lang]);
      assert.equal(MONTH_LABELS[lang].length, 12);
      assert.ok(DAY_SHORT_LABELS[lang]);
    }
  });

  it("6. PWA Manifest & static asset headers check", async () => {
    const manifestPath = path.resolve("public/manifest.webmanifest");
    assert.ok(fs.existsSync(manifestPath));
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    assert.equal(manifest.name, "Brussels Fast Bike Stats — Big Bike Counter");
    assert.equal(manifest.display, "standalone");
    assert.ok(Array.isArray(manifest.icons));
    assert.ok(manifest.icons.length > 0);
  });

  it("7. Server security headers and CORS / CSP checks", async () => {
    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.ok(res.headers.get("content-security-policy")?.includes("default-src 'self'"));
  });

  it("8. Server malformed JSON & method constraint handling", async () => {
    const badRes = await fetch(`${baseUrl}/api/gracq/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{ malformed-json...",
    });
    assert.equal(badRes.status, 400);
    const badData = await badRes.json();
    assert.equal(badData.error, "Bad Request");

    const methodRes = await fetch(`${baseUrl}/api/healthz`, {
      method: "PUT",
    });
    assert.equal(methodRes.status, 405);
    assert.equal(methodRes.headers.get("allow"), "GET, HEAD, POST, OPTIONS");
  });
});
