import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-never-called";
process.env.ADMIN_API_TOKEN = "test-placeholder-admin-token";

const serverModule = await import("../server.ts");
const {
  app,
  sanitizeCsvCell,
  buildGracqSystemInstruction,
  getClientIp,
  isTrustedFastlyProxyIp,
  resetServerStateForTesting,
} = serverModule;

describe("[BFBS-HARDEN-R155] Offline edges: sw.js, server.ts & nd-analytics.js", () => {
  const swPath = path.resolve(process.cwd(), "public", "sw.js");
  const ndAnalyticsPath = path.resolve(process.cwd(), "public", "nd-analytics.js");

  it("1. public/sw.js syntax and structural edge invariants", () => {
    assert.equal(fs.existsSync(swPath), true);
    const code = fs.readFileSync(swPath, "utf-8");
    assert.ok(code.includes("install"));
    assert.ok(code.includes("fetch"));
    assert.ok(code.includes("activate"));
    // Ensure zero PII or private IPs or real API keys
    assert.equal(/\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/.test(code), false);
    assert.equal(/AIzaSy[0-9a-zA-Z_-]{33}/.test(code), false);
  });

  it("2. server.ts helper functions & CSV sanitization edge invariants", async () => {
    assert.equal(sanitizeCsvCell("normal text"), "normal text");
    assert.equal(sanitizeCsvCell("=CMD|'/C calc'!A0"), `"'=CMD|'/C calc'!A0"`);
    assert.equal(sanitizeCsvCell("+SUM(1,2)"), `"'+SUM(1,2)"`);
    assert.equal(sanitizeCsvCell("-2+3"), `"'-2+3"`);
    assert.equal(sanitizeCsvCell("@HYPERLINK"), `"'@HYPERLINK"`);
    assert.equal(sanitizeCsvCell(null as any), "");

    const systemInstruction = await buildGracqSystemInstruction();
    assert.equal(typeof systemInstruction, "string");
    assert.ok(systemInstruction.length > 50);

    assert.equal(isTrustedFastlyProxyIp("8.8.8.8"), false);
    assert.equal(getClientIp({ headers: {} } as any), "unknown");
  });

  it("3. public/nd-analytics.js structure & PII redaction rules verification", () => {
    assert.equal(fs.existsSync(ndAnalyticsPath), true);
    const code = fs.readFileSync(ndAnalyticsPath, "utf-8");
    assert.ok(code.includes("G-YQNYQKCE0D"));
    assert.ok(code.includes("ALLOWED_EVENTS"));
    assert.ok(code.includes("ALLOWED_PARAMS"));

    // Evaluate nd-analytics.js in a vm sandbox to test helper exports / functions if exposed or structured safely
    const sandbox: any = {
      window: { location: { hostname: "fb.netdev.be" } },
      document: {
        createElement: () => ({
          style: {},
          appendChild: () => {},
          remove: () => {},
          setAttribute: () => {},
          addEventListener: () => {},
        }),
        body: { appendChild: () => {} },
        addEventListener: () => {},
        removeEventListener: () => {},
        cookie: "",
      },
      navigator: { userAgent: "test-agent" },
      localStorage: { getItem: () => null, setItem: () => {} },
      console: { log: () => {}, warn: () => {}, error: () => {} },
    };
    sandbox.self = sandbox;
    assert.doesNotThrow(() => {
      vm.createContext(sandbox);
      vm.runInContext(code, sandbox);
    });
  });

  it("4. Express server health and security headers edge test", async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const res = await fetch(`${baseUrl}/api/healthz`);
      assert.equal(res.status, 200);
      const data = await res.json() as any;
      assert.equal(data.status, "ok");
      assert.ok(!JSON.stringify(data).includes("test-placeholder"));
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
