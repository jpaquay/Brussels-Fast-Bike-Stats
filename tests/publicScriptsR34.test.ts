import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isAbortError, isRetryableStatus } from "../src/services/fetchWithRetry.ts";
import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from "../src/services/chartAxis.ts";

// Ensure server standalone start is skipped if server is imported
process.env.SKIP_STANDALONE_START = "1";

describe("[BFBS-PUBLIC-R34] Offline edge tests for public scripts, worklet, and retry/chart helpers", () => {
  const ndAnalyticsPath = path.resolve(process.cwd(), "public/nd-analytics.js");
  const pcmWorkletPath = path.resolve(process.cwd(), "public/pcm-capture-worklet.js");

  it("public/nd-analytics.js exists and contains expected GA4 configuration and security guarantees", () => {
    assert.equal(fs.existsSync(ndAnalyticsPath), true);
    const content = fs.readFileSync(ndAnalyticsPath, "utf-8");

    // Verify constants and security guarantees
    assert.ok(content.includes("G-YQNYQKCE0D"));
    assert.ok(content.includes("nd_consent"));
    assert.ok(content.includes("ALLOWED_EVENTS"));
    assert.ok(content.includes("ALLOWED_PARAMS"));
    assert.ok(content.includes("cleanVal"));

    // Ensure zero hardcoded private IPs, real human emails, or secrets
    const privateIpRegex = /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/;
    assert.equal(privateIpRegex.test(content), false);
    assert.equal(/PRIVATE KEY/i.test(content), false);
    const userEmailRegex = /\b[A-Za-z0-9._%+-]+@(?!gserviceaccount\.com)[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/;
    assert.equal(userEmailRegex.test(content), false);
  });

  it("public/pcm-capture-worklet.js exists and defines PcmCaptureProcessor correctly", () => {
    assert.equal(fs.existsSync(pcmWorkletPath), true);
    const content = fs.readFileSync(pcmWorkletPath, "utf-8");

    assert.ok(content.includes("PcmCaptureProcessor"));
    assert.ok(content.includes("AudioWorkletProcessor"));
    assert.ok(content.includes("registerProcessor"));
    assert.ok(content.includes("pcm-capture-processor"));

    // Security check
    assert.equal(privateIpRegexCheck(content), false);
  });

  it("fetchWithRetry helpers handle edge cases robustly", () => {
    // isAbortError
    assert.equal(isAbortError({ name: "AbortError" }), true);
    assert.equal(isAbortError(new Error("aborted")), false);
    assert.equal(isAbortError({ name: "TypeError" }), false);
    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError(undefined), false);
    assert.equal(isAbortError("AbortError"), false);

    // isRetryableStatus
    assert.equal(isRetryableStatus(408), true);
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(599), true);
    assert.equal(isRetryableStatus(200), false);
    assert.equal(isRetryableStatus(404), false);
    assert.equal(isRetryableStatus(0), false);
    assert.equal(isRetryableStatus(NaN), false);
    assert.equal(isRetryableStatus(null as any), false);
  });

  it("chartAxis pure helpers handle extreme scales and degenerate inputs without failing", () => {
    // formatAxisTick extreme scales
    assert.equal(formatAxisTick(0), "0");
    assert.equal(formatAxisTick(-0), "0");
    assert.equal(formatAxisTick(NaN), "0");
    assert.equal(formatAxisTick(Infinity), "0");
    assert.equal(formatAxisTick(500), "500");
    assert.equal(formatAxisTick(1500), "1.5k");
    assert.equal(formatAxisTick(2500000), "2.5M");
    assert.equal(formatAxisTick(3500000000), "3.5B");
    assert.equal(formatAxisTick(4500000000000), "4.5T");
    assert.equal(formatAxisTick(-2500), "-2.5k");
    assert.equal(formatAxisTick("12345"), "12k");

    // formatPercentAxisTick with custom options & bounds
    assert.equal(formatPercentAxisTick(50), "50%");
    assert.equal(formatPercentAxisTick(120, { min: 0, max: 100 }), "100%");
    assert.equal(formatPercentAxisTick(-10, { min: 0, max: 100 }), "0%");
    assert.equal(formatPercentAxisTick(null, { min: 10, max: 90 }), "10%");

    // niceAxisMax edge cases
    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(-50), 10);
    assert.equal(niceAxisMax(NaN), 10);
    assert.equal(niceAxisMax(12), 20);
    assert.equal(niceAxisMax(150), 200);

    // computeSafeAxisUpperBound edge cases
    assert.equal(computeSafeAxisUpperBound([]), 10);
    assert.equal(computeSafeAxisUpperBound([0, -5, 0]), 10);
    assert.equal(computeSafeAxisUpperBound([42], { minMax: 50 }), 50);
    assert.equal(computeSafeAxisUpperBound([100, 200], { headroomRatio: 0.1 }), 250);
  });

  it("server module can be imported cleanly when SKIP_STANDALONE_START is set", async () => {
    const serverModule = await import("../server.ts");
    assert.ok(serverModule);
    assert.equal(typeof serverModule.resetServerStateForTesting, "function");
  });
});

function privateIpRegexCheck(content: string): boolean {
  const privateIpRegex = /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/;
  return privateIpRegex.test(content) || /PRIVATE KEY/i.test(content);
}
