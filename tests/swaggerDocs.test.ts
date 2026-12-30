import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as vm from "node:vm";

import {
  openApiSpec,
  renderSwaggerCss,
  renderSwaggerHtml,
  renderSwaggerInitJs,
} from "../src/data/swaggerDocs";

const HTTP_METHODS = new Set(["get", "post", "put", "delete", "patch", "options", "head"]);
const VALID_PARAM_LOCATIONS = new Set(["query", "header", "path", "cookie"]);
const VALID_SCHEMA_TYPES = new Set(["string", "number", "integer", "boolean", "array", "object"]);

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

function validateSchemaNode(schema: any, pointer: string): void {
  assert.equal(typeof schema, "object", `${pointer} schema must be an object`);
  assert.ok(schema !== null && !Array.isArray(schema), `${pointer} schema must be a plain object`);

  if (schema.type !== undefined) {
    assert.ok(VALID_SCHEMA_TYPES.has(schema.type), `${pointer} has unsupported schema type: ${String(schema.type)}`);
  }

  if (schema.enum !== undefined) {
    assert.ok(Array.isArray(schema.enum) && schema.enum.length > 0, `${pointer} enum must be a non-empty array`);
    assert.equal(new Set(schema.enum).size, schema.enum.length, `${pointer} enum values must be unique`);
  }

  if (schema.minimum !== undefined && schema.maximum !== undefined) {
    assert.ok(
      typeof schema.minimum === "number" && typeof schema.maximum === "number" && schema.minimum <= schema.maximum,
      `${pointer} minimum must be <= maximum`,
    );
  }

  if (schema.example !== undefined && schema.type !== undefined) {
    const ex = schema.example;
    if (schema.type === "string") assert.equal(typeof ex, "string", `${pointer} example must be a string`);
    if (schema.type === "boolean") assert.equal(typeof ex, "boolean", `${pointer} example must be a boolean`);
    if (schema.type === "number") assert.equal(typeof ex, "number", `${pointer} example must be a number`);
    if (schema.type === "integer") {
      assert.ok(typeof ex === "number" && Number.isInteger(ex), `${pointer} example must be an integer`);
    }
    if (schema.type === "array") assert.ok(Array.isArray(ex), `${pointer} example must be an array`);
    if (schema.type === "object") {
      assert.ok(ex !== null && typeof ex === "object" && !Array.isArray(ex), `${pointer} example must be an object`);
    }
    if (schema.enum !== undefined) {
      assert.ok(schema.enum.includes(ex), `${pointer} example must be one of enum values`);
    }
  }

  if (schema.type === "array" && schema.items) {
    validateSchemaNode(schema.items, `${pointer}.items`);
  }

  if (schema.properties && typeof schema.properties === "object") {
    for (const [propName, propSchema] of Object.entries(schema.properties)) {
      validateSchemaNode(propSchema, `${pointer}.properties.${propName}`);
    }
  }

  if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
    validateSchemaNode(schema.additionalProperties, `${pointer}.additionalProperties`);
  }
}

describe("src/data/swaggerDocs.ts: OpenAPI 3.0 schema validity, leak guards & renderers", () => {
  it("exports a structurally valid OpenAPI 3.0.0 specification", () => {
    assert.equal(openApiSpec.openapi, "3.0.0");
    assert.ok(openApiSpec.info.title.trim().length > 0);
    assert.match(openApiSpec.info.version, /^\d+\.\d+\.\d+$/);
    assert.ok(openApiSpec.info.description.trim().length > 20);

    assert.ok(Array.isArray(openApiSpec.servers) && openApiSpec.servers.length >= 1);
    for (const server of openApiSpec.servers) {
      assert.ok(
        server.url === "/" || server.url.startsWith("https://"),
        `Server URL must be relative '/' or https://, got: ${server.url}`,
      );
      assert.ok(server.description.trim().length > 0);
    }

    assert.ok(openApiSpec.externalDocs.url.startsWith("https://"));
    assert.ok(openApiSpec.externalDocs.description.trim().length > 0);

    const pathEntries = Object.entries(openApiSpec.paths);
    assert.ok(pathEntries.length >= 16, `Expected at least 16 documented paths, found ${pathEntries.length}`);

    for (const [routePath, pathItem] of pathEntries) {
      assert.ok(routePath.startsWith("/"), `Path must start with '/': ${routePath}`);
      const methods = Object.entries(pathItem as Record<string, any>);
      assert.ok(methods.length > 0, `Path ${routePath} must define at least one HTTP operation`);

      for (const [method, operation] of methods) {
        assert.ok(HTTP_METHODS.has(method.toLowerCase()), `Unsupported method ${method} on ${routePath}`);
        const opPtr = `${method.toUpperCase()} ${routePath}`;

        assert.equal(typeof operation.summary, "string", `${opPtr} requires summary`);
        assert.ok(operation.summary.trim().length > 0, `${opPtr} summary must be non-empty`);
        assert.equal(typeof operation.description, "string", `${opPtr} requires description`);
        assert.ok(operation.description.trim().length > 0, `${opPtr} description must be non-empty`);

        if (operation.parameters !== undefined) {
          assert.ok(Array.isArray(operation.parameters), `${opPtr} parameters must be an array`);
          const seen = new Set<string>();
          for (const param of operation.parameters) {
            assert.ok(typeof param.name === "string" && param.name.trim().length > 0, `${opPtr} param name required`);
            assert.ok(VALID_PARAM_LOCATIONS.has(param.in), `${opPtr} param ${param.name} has invalid 'in': ${param.in}`);
            assert.equal(typeof param.required, "boolean", `${opPtr} param ${param.name} required must be boolean`);
            const key = `${param.in}:${param.name}`;
            assert.ok(!seen.has(key), `${opPtr} has duplicate parameter ${key}`);
            seen.add(key);
            validateSchemaNode(param.schema, `${opPtr}.parameters[${param.name}].schema`);
          }
        }

        if (operation.requestBody !== undefined) {
          assert.equal(typeof operation.requestBody.required, "boolean", `${opPtr} requestBody.required must be boolean`);
          const jsonContent = operation.requestBody.content?.["application/json"];
          assert.ok(jsonContent?.schema, `${opPtr} requestBody must define application/json schema`);
          validateSchemaNode(jsonContent.schema, `${opPtr}.requestBody.schema`);
        }

        assert.ok(operation.responses && typeof operation.responses === "object", `${opPtr} requires responses`);
        const statusCodes = Object.keys(operation.responses);
        assert.ok(statusCodes.length > 0, `${opPtr} must declare at least one response`);
        for (const code of statusCodes) {
          assert.match(code, /^[1-5]\d{2}$/, `${opPtr} has invalid HTTP status code key: ${code}`);
          const resp = operation.responses[code];
          assert.ok(typeof resp.description === "string" && resp.description.trim().length > 0, `${opPtr} ${code} missing description`);
          if (resp.content && typeof resp.content === "object") {
            for (const [mediaType, mediaObj] of Object.entries(resp.content as Record<string, any>)) {
              if (mediaObj?.schema) {
                validateSchemaNode(mediaObj.schema, `${opPtr}.responses[${code}].content[${mediaType}].schema`);
              }
            }
          }
        }
      }
    }
  });

  it("contains zero localhost, loopback, private-IP, homelab, or secret leaks across all exports", () => {
    const surfaces: Array<{ name: string; text: string }> = [
      { name: "openApiSpec", text: JSON.stringify(openApiSpec) },
      { name: "renderSwaggerCss()", text: renderSwaggerCss() },
      { name: "renderSwaggerHtml()", text: renderSwaggerHtml() },
      { name: "renderSwaggerInitJs()", text: renderSwaggerInitJs() },
    ];

    for (const { name, text } of surfaces) {
      for (const { label, pattern } of LEAK_PATTERNS) {
        assert.doesNotMatch(text, pattern, `${name} leaked forbidden pattern (${label})`);
      }
    }
  });

  it("renderSwaggerCss() outputs balanced, accessible, self-contained CSS without external urls", () => {
    const css = renderSwaggerCss();
    const opens = (css.match(/\{/g) || []).length;
    const closes = (css.match(/\}/g) || []).length;
    assert.ok(opens > 10 && opens === closes, `Unbalanced CSS braces: {=${opens}, }=${closes}`);
    assert.match(css, /:focus-visible\s*\{/);
    assert.match(css, /\.swagger-ui \.topbar\s*\{\s*display:\s*none;\s*\}/);
    assert.match(css, /min-height:\s*44px/);
    assert.doesNotMatch(css, /@import\b/i);
    assert.doesNotMatch(css, /url\s*\(\s*['"]?https?:/i);
  });

  it("renderSwaggerHtml() outputs valid self-hosted HTML5 without external CDN scripts or inline script bodies", () => {
    const html = renderSwaggerHtml();
    assert.match(html, /^<!DOCTYPE html>/i);
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1\.0">/);
    assert.match(html, /<header class="top-header">/);
    assert.match(html, /<a href="\/">/);
    assert.match(html, /id="swagger-ui"/);

    // Every stylesheet and script tag must reference self-hosted absolute paths
    const assetUrls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(assetUrls.length >= 6);
    for (const url of assetUrls) {
      assert.ok(url.startsWith("/"), `Expected self-hosted relative path, got: ${url}`);
      assert.doesNotMatch(url, /^\/\//, `Protocol-relative external URL forbidden: ${url}`);
    }

    // No inline <script> execution blocks (strict CSP compliance)
    const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    assert.equal(inlineScripts.length, 3);
    for (const [, attrs, body] of inlineScripts) {
      assert.match(attrs, /\bsrc="\//, "Every script tag must use a self-hosted src attribute");
      assert.equal(body.trim(), "", "Inline script body must be empty for CSP compliance");
    }
  });

  it("renderSwaggerInitJs() compiles cleanly, sets validatorUrl: null, and hardens Swagger DOM onComplete", () => {
    const source = renderSwaggerInitJs();
    // Must parse cleanly as standalone JS
    assert.doesNotThrow(() => new vm.Script(source, { filename: "swagger-init.js" }));

    let loadHandler: (() => void) | undefined;
    let capturedConfig: any = null;

    const createMockEl = (initialAttrs: Record<string, string> = {}) => {
      const attrs = new Map<string, string>(Object.entries(initialAttrs));
      return {
        getAttribute: (name: string) => attrs.get(name) ?? null,
        setAttribute: (name: string, val: string) => {
          attrs.set(name, val);
        },
        removeAttribute: (name: string) => {
          attrs.delete(name);
        },
        snapshot: () => Object.fromEntries(attrs.entries()),
      };
    };

    const selectUnlabelled0 = createMockEl();
    const selectPreset = createMockEl({ "aria-label": "Custom Label" });
    const selectUnlabelled2 = createMockEl();
    const nestedLink = createMockEl({ href: "#/default/get_api_healthz" });

    let containerRef: any = {
      querySelectorAll: (selector: string) => {
        if (selector === "select") return [selectUnlabelled0, selectPreset, selectUnlabelled2];
        if (selector === "button.opblock-summary-control a.nostyle") return [nestedLink];
        return [];
      },
    };

    const sandbox: Record<string, any> = {
      window: {
        addEventListener: (event: string, fn: () => void) => {
          if (event === "load") loadHandler = fn;
        },
      },
      document: {
        getElementById: (id: string) => (id === "swagger-ui" ? containerRef : null),
      },
      SwaggerUIBundle: Object.assign(
        (cfg: any) => {
          capturedConfig = cfg;
        },
        { presets: { apis: "APIS_PRESET" }, plugins: { DownloadUrl: "DOWNLOAD_URL_PLUGIN" } },
      ),
      SwaggerUIStandalonePreset: "STANDALONE_PRESET",
    };

    vm.runInNewContext(source, sandbox, { filename: "swagger-init.js" });
    assert.equal(typeof loadHandler, "function", "Expected window load listener to be registered");
    loadHandler!();

    assert.ok(capturedConfig, "Expected SwaggerUIBundle to be invoked on load");
    assert.equal(capturedConfig.url, "/api-docs/openapi.json");
    assert.equal(capturedConfig.dom_id, "#swagger-ui");
    assert.equal(capturedConfig.deepLinking, true);
    assert.equal(capturedConfig.validatorUrl, null);
    assert.equal(capturedConfig.layout, "StandaloneLayout");
    assert.deepEqual([...capturedConfig.presets], ["APIS_PRESET", "STANDALONE_PRESET"]);
    assert.deepEqual([...capturedConfig.plugins], ["DOWNLOAD_URL_PLUGIN"]);

    // Execute onComplete with mock DOM
    capturedConfig.onComplete();
    assert.equal(selectUnlabelled0.getAttribute("aria-label"), "API Server");
    assert.equal(selectPreset.getAttribute("aria-label"), "Custom Label");
    assert.equal(selectUnlabelled2.getAttribute("aria-label"), "Parameter option 3");
    assert.deepEqual(nestedLink.snapshot(), {
      tabindex: "-1",
      role: "presentation",
    });

    // Execute onComplete safely when #swagger-ui container is absent
    containerRef = null;
    assert.doesNotThrow(() => capturedConfig.onComplete());
  });
});
