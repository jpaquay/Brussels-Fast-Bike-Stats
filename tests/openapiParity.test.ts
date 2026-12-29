import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-never-called";
process.env.ADMIN_API_TOKEN = "test-placeholder-admin-token";

const serverModule = await import("../server.ts");
const { app } = serverModule;

const originalFetch = globalThis.fetch;
let server: http.Server;
let baseUrl: string;

describe("Track 4: OpenAPI 3.0 Contract Parity against Live BFF Routes", () => {
  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  it("GET /api-docs/openapi.json exposes valid OpenAPI 3.0 specification matching all server routes", async () => {
    const res = await originalFetch(`${baseUrl}/api-docs/openapi.json`);
    assert.equal(res.status, 200);
    const spec = await res.json();

    assert.equal(spec.openapi, "3.0.0");
    assert.ok(spec.info, "Spec must have info object");
    assert.ok(spec.paths, "Spec must have paths object");

    const requiredPaths = [
      "/bike/api/counts/",
      "/api/bike-data",
      "/api/bike-devices",
      "/api/bike-history",
      "/api/bike-history-query",
      "/api/weather",
      "/api/aggregated-stats",
      "/api/healthz",
      "/api/corridors",
      "/api/export.csv",
      "/api/chat",
      "/api/maps-chat",
      "/api/image",
      "/api/stats-analysis",
      "/api/voice-config",
      "/api/admin/backfill"
    ];

    for (const p of requiredPaths) {
      assert.ok(spec.paths[p], `OpenAPI spec missing path: ${p}`);
    }
  });

  it("enforces deterministic contract response codes for /api/voice-config, /api/bike-history, and GET /api/admin/backfill", async () => {
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith(baseUrl)) {
        return originalFetch(input, init);
      }
      if (url.includes("data.mobility.brussels")) {
        return new Response(JSON.stringify({ data: { CB1101: [] } }), { status: 200 });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    // 1. /api/voice-config -> 200 OK
    const voiceRes = await originalFetch(`${baseUrl}/api/voice-config`);
    assert.equal(voiceRes.status, 200);
    const voiceData = await voiceRes.json();
    assert.ok("wsUrl" in voiceData);

    // 2. /api/bike-history -> 200 OK
    const historyRes = await originalFetch(`${baseUrl}/api/bike-history`);
    assert.equal(historyRes.status, 200);

    // 3. GET /api/admin/backfill -> 405 Method Not Allowed
    const backfillRes = await originalFetch(`${baseUrl}/api/admin/backfill`);
    assert.equal(backfillRes.status, 405);
    assert.equal(backfillRes.headers.get("allow"), "POST");
    const backfillErr = await backfillRes.json();
    assert.equal(backfillErr.error, "Method Not Allowed");

    globalThis.fetch = originalFetch;
  });
});
