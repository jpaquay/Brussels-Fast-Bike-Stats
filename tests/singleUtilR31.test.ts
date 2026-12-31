import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { renderSwaggerCss, renderSwaggerHtml, renderSwaggerInitJs } from "../src/data/swaggerDocs.ts";

// Prevent server.ts from binding PORT=3000 or launching Vite middleware during tests
process.env.SKIP_STANDALONE_START = "1";

const serverModule = await import("../server.ts");
const { buildGracqSystemInstruction, resetServerStateForTesting } = serverModule;

const originalFetch = globalThis.fetch;

describe("BFBS-SINGLE-UTIL-R31: Swagger documentation and Gracq system instruction helpers", () => {
  beforeEach(() => {
    resetServerStateForTesting();
    globalThis.fetch = async () => new Response("Down", { status: 503 });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("renderSwaggerCss produces valid, scoped CSS with focus outlines and theme colors", () => {
    const css = renderSwaggerCss();
    assert.equal(typeof css, "string");
    assert.ok(css.includes("box-sizing: border-box;"));
    assert.ok(css.includes(":focus-visible"));
    assert.ok(css.includes(".top-header"));
    assert.ok(css.includes(".swagger-ui"));
    assert.ok(css.length > 500);
  });

  it("renderSwaggerHtml produces valid HTML with accessibility metadata and asset links", () => {
    const html = renderSwaggerHtml();
    assert.equal(typeof html, "string");
    assert.ok(html.includes("<!DOCTYPE html>"));
    assert.ok(html.includes("lang=\"en\""));
    assert.ok(html.includes("Brussels Big Bike Counter"));
    assert.ok(html.includes("/api-docs/swagger.css"));
    assert.ok(html.includes("/api-docs/swagger-init.js"));
    assert.ok(html.includes("Return to Dashboard"));
  });

  it("renderSwaggerInitJs configures SwaggerUI with deep linking, download plugin, and accessibility selectors", () => {
    const js = renderSwaggerInitJs();
    assert.equal(typeof js, "string");
    assert.ok(js.includes("SwaggerUIBundle"));
    assert.ok(js.includes("url: \"/api-docs/openapi.json\""));
    assert.ok(js.includes("deepLinking: true"));
    assert.ok(js.includes("aria-label"));
    assert.ok(js.includes("tabindex"));
  });

  it("buildGracqSystemInstruction generates trilingual directives and digests successfully", async () => {
    const instEn = await buildGracqSystemInstruction("en");
    assert.equal(typeof instEn, "string");
    assert.ok(instEn.includes("Language: Respond in English."));

    const instFr = await buildGracqSystemInstruction("fr");
    assert.equal(typeof instFr, "string");
    assert.ok(instFr.includes("Language: Respond in French (français)."));

    const instNl = await buildGracqSystemInstruction("nl");
    assert.equal(typeof instNl, "string");
    assert.ok(instNl.includes("Language: Respond in Dutch (Nederlands)."));

    // Default / invalid language fallback
    const instDefault = await buildGracqSystemInstruction("invalid-lang");
    assert.equal(typeof instDefault, "string");
    assert.ok(instDefault.includes("Language: Respond in English."));

    const instNull = await buildGracqSystemInstruction(null);
    assert.equal(typeof instNull, "string");
    assert.ok(instNull.includes("Language: Respond in English."));
  });
});
