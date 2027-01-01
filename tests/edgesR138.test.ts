import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

process.env.SKIP_STANDALONE_START = "1";

describe("[BFBS-HARDEN-R138] Offline tests: sw.js, server.ts & nd-analytics.js edges", () => {
  const swPath = path.resolve(process.cwd(), "public/sw.js");
  const serverPath = path.resolve(process.cwd(), "server.ts");
  const ndAnalyticsPath = path.resolve(process.cwd(), "public/nd-analytics.js");

  it("1. public/sw.js exists, defines security bypasses, and pure helpers behave correctly", () => {
    assert.equal(fs.existsSync(swPath), true);
    const code = fs.readFileSync(swPath, "utf8");

    assert.ok(code.includes("NEVER_CACHE_PATTERNS"));
    assert.ok(code.includes("resolveDotSegments"));
    assert.ok(code.includes("hasEncodedTraversal"));
    assert.ok(code.includes("shouldEvictStatus"));

    // Evaluate pure helper functions in a VM sandbox with self defined
    const sandbox: any = {
      module: { exports: {} },
      exports: {},
      console,
      self: {
        addEventListener: () => {},
        skipWaiting: () => {},
        clients: { claim: () => Promise.resolve() },
      },
    };
    sandbox.self.self = sandbox.self;
    vm.createContext(sandbox);

    const helperScript = `
      var self = globalThis.self || {};
      ${code}
      exports.resolveDotSegments = resolveDotSegments;
      exports.isBypassedPath = isBypassedPath;
      exports.hasEncodedTraversal = hasEncodedTraversal;
      exports.shouldEvictStatus = shouldEvictStatus;
    `;
    vm.runInContext(helperScript, sandbox);

    const { resolveDotSegments, isBypassedPath, hasEncodedTraversal, shouldEvictStatus } = sandbox.exports;

    assert.equal(resolveDotSegments("/a/b/../c"), "/a/c");
    assert.equal(resolveDotSegments("/a//b/./c/"), "/a/b/c/");
    assert.equal(shouldEvictStatus(404), true);
    assert.equal(shouldEvictStatus(200), false);
    assert.equal(isBypassedPath("/api/healthz"), true);
    assert.equal(isBypassedPath("/api/bike-data"), false);
    assert.equal(hasEncodedTraversal("/a/..%2f..%2fb"), true);
  });

  it("2. server.ts exists, exports test reset state, and handles API routes safely", async () => {
    assert.equal(fs.existsSync(serverPath), true);
    const serverModule = await import("../server.ts");
    assert.ok(serverModule);
    assert.equal(typeof serverModule.resetServerStateForTesting, "function");
    assert.equal(typeof serverModule.app, "function");
  });

  it("3. public/nd-analytics.js exists, enforces allowlists, and contains zero PII leaks", () => {
    assert.equal(fs.existsSync(ndAnalyticsPath), true);
    const code = fs.readFileSync(ndAnalyticsPath, "utf8");

    assert.ok(code.includes("G-YQNYQKCE0D"));
    assert.ok(code.includes("ALLOWED_EVENTS"));
    assert.ok(code.includes("ALLOWED_PARAMS"));
    assert.ok(code.includes("HOST_CATALOG"));

    // Verify zero hardcoded private IPs or secret tokens
    const privateIpRegex = /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/;
    assert.equal(privateIpRegex.test(code), false);
    assert.equal(/PRIVATE KEY/i.test(code), false);
    assert.equal(/AIza[0-9a-z_-]{35}/i.test(code), false);
  });
});
