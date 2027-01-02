import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

// Prevent server.ts from binding PORT=3000 or starting Vite middleware during tests
process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r218";
process.env.ADMIN_API_TOKEN = "test-placeholder-admin-token-r218";

import { STATIONS, CORRIDORS, CORRIDOR_MAP, BRUSSELS_BOUNDS } from "../src/data/stations.ts";
import { openApiSpec } from "../src/data/swaggerDocs.ts";
import { getActiveFocusTrapDepth } from "../src/hooks/useFocusTrap.ts";
import { isEditableTarget, TAB_SHORTCUT_KEYS } from "../src/hooks/useKeyboardShortcuts.ts";

const serverModule = await import("../server.ts");
const {
  app,
  isUpstreamTimeoutError,
  cancelResponseBodySafe,
  sanitizeCsvCell,
} = serverModule;

describe("[BFBS-HARDEN-R218] Offline tests: data, hooks & server edge cases", () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it("1. src/data/ stations & swaggerDocs validation and robustness", () => {
    assert.ok(STATIONS.length >= 18, "Should have at least 18 Brussels Mobility stations");
    for (const station of STATIONS) {
      assert.ok(station.id, "Station has ID");
      assert.ok(station.coordinates, "Station has coordinates");
      assert.ok(
        station.coordinates.lat >= BRUSSELS_BOUNDS.minLat &&
        station.coordinates.lat <= BRUSSELS_BOUNDS.maxLat &&
        station.coordinates.lng >= BRUSSELS_BOUNDS.minLng &&
        station.coordinates.lng <= BRUSSELS_BOUNDS.maxLng,
        `Station ${station.id} coordinates within Brussels bounds`
      );
      assert.ok(CORRIDOR_MAP[station.corridor], `Station ${station.id} belongs to a valid corridor`);
    }

    assert.ok(CORRIDORS.length >= 6);
    assert.equal(CORRIDOR_MAP['pentagon'].id, 'pentagon');

    // OpenAPI Spec validation
    assert.equal(openApiSpec.openapi, "3.0.0");
    assert.ok(openApiSpec.info.title.includes("Brussels"));
    assert.ok(openApiSpec.paths["/bike/api/counts/"]);
    assert.ok(openApiSpec.paths["/api/bike-data"]);
  });

  it("2. src/hooks/ useFocusTrap & useKeyboardShortcuts edge cases", () => {
    // Focus trap depth starts at 0
    assert.equal(getActiveFocusTrapDepth(), 0);

    // Keyboard shortcuts editable target check
    const mockInput = {
      tagName: 'INPUT',
      getAttribute: () => null,
      isContentEditable: false,
    };
    assert.equal(isEditableTarget(mockInput as any), true);

    const mockDiv = {
      tagName: 'DIV',
      getAttribute: () => null,
      isContentEditable: false,
      closest: () => null,
    };
    assert.equal(isEditableTarget(mockDiv as any), false);

    assert.equal(TAB_SHORTCUT_KEYS.dashboard, '1');
    assert.equal(TAB_SHORTCUT_KEYS.analytics, '3');
  });

  it("3. server.ts security headers, method allowlist & error handling", async () => {
    // Test /api/bike-data (or root) security headers
    const res = await fetch(`${baseUrl}/api/bike-data`, { method: "OPTIONS" });
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(res.headers.get("X-Frame-Options"), "DENY");
    assert.equal(res.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin");
    assert.ok(res.headers.get("Content-Security-Policy")?.includes("default-src 'self'"));

    // Test Method Not Allowed (PUT)
    const putRes = await fetch(`${baseUrl}/api/bike-data`, { method: "PUT" });
    assert.equal(putRes.status, 405);
    assert.equal(putRes.headers.get("Allow"), "GET, HEAD, POST, OPTIONS");
    const jsonErr = await putRes.json();
    assert.equal(jsonErr.error, "Method Not Allowed");
  });

  it("4. server.ts upstream timeout & CSV sanitization helpers", () => {
    const timeoutErr = { name: "TimeoutError", message: "Request timed out" };
    const abortErr = { name: "AbortError", message: "Aborted" };
    const genericErr = { name: "TypeError", message: "Network error" };

    assert.equal(isUpstreamTimeoutError(timeoutErr), true);
    assert.equal(isUpstreamTimeoutError(abortErr), true);
    assert.equal(isUpstreamTimeoutError(genericErr), false);
    assert.equal(isUpstreamTimeoutError(null), false);

    // CSV cell sanitization / formula injection guard
    assert.equal(sanitizeCsvCell("normal text"), "normal text");
    assert.equal(sanitizeCsvCell("=CMD|'/C calc'!A0"), `"'=CMD|'/C calc'!A0"`);
    assert.equal(sanitizeCsvCell(12345), "12345");
  });

  it("5. server.ts stream cancellation safety helper", () => {
    let cancelled = false;
    const fakeResponseWithBody = {
      body: {
        cancel() {
          cancelled = true;
          return Promise.resolve();
        }
      }
    };
    cancelResponseBodySafe(fakeResponseWithBody);
    assert.equal(cancelled, true);

    // Safe when response or body is null/undefined
    assert.doesNotThrow(() => cancelResponseBodySafe(null));
    assert.doesNotThrow(() => cancelResponseBodySafe({}));
  });
});
