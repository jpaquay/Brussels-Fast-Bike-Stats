import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "sec-test-key";
process.env.ADMIN_API_TOKEN = "sec-test-admin";

const serverModule = await import("../server.ts");
const { app, resetServerStateForTesting } = serverModule;

let server: http.Server;
let baseUrl: string;
const originalFetch = globalThis.fetch;

describe("Track 4: Security/CSP, Swagger validatorUrl, PWA Manifest & Keyboard/ARIA Accessibility Regression Suite", () => {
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

  it("1. server.ts enforces comprehensive CSP, HSTS, and security headers", async () => {
    const res = await originalFetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);

    // Standard hardening headers
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.equal(res.headers.get("x-powered-by"), null);
    assert.equal(res.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");
    assert.equal(res.headers.get("cross-origin-resource-policy"), "same-origin");

    const csp = res.headers.get("content-security-policy");
    assert.ok(csp, "Content-Security-Policy must be present");
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /style-src/);
    assert.match(csp, /img-src 'self' data:/);
    assert.match(csp, /connect-src 'self'/);
    assert.ok(!csp.includes("unsafe-eval"), "CSP must forbid unsafe-eval");

    // HSTS in production/secure context
    const hstsRes = await originalFetch(`${baseUrl}/api/healthz`, {
      headers: { "x-forwarded-proto": "https" },
    });
    assert.match(
      hstsRes.headers.get("strict-transport-security") || "",
      /max-age=31536000;\s*includeSubDomains;\s*preload/
    );
  });

  it("2. Swagger UI endpoint configures validatorUrl: null (regression guard for 4c3a40f)", async () => {
    const initJsRes = await originalFetch(`${baseUrl}/api-docs/swagger-init.js`);
    assert.equal(initJsRes.status, 200);
    const initJs = await initJsRes.text();
    assert.match(initJs, /validatorUrl:\s*null/, "Swagger UI must set validatorUrl: null to disable external validation calls");
  });

  it("3. Public PWA manifest and icon integrity checks", () => {
    const manifestPath = path.join(process.cwd(), "public", "manifest.webmanifest");
    assert.ok(fs.existsSync(manifestPath), "Manifest file must exist");
    const manifestRaw = fs.readFileSync(manifestPath, "utf8");
    const manifest = JSON.parse(manifestRaw);

    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.start_url, "/");
    assert.ok(manifest.name, "Manifest must have a name");
    assert.ok(manifest.short_name, "Manifest must have a short_name");
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0, "Manifest must define icons");
    assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 2, "Manifest must define app shortcuts");

    // Check all referenced icon files exist on disk with non-zero size
    for (const icon of manifest.icons) {
      const iconPath = path.join(process.cwd(), "public", icon.src.replace(/^\//, ""));
      assert.ok(fs.existsSync(iconPath), `Manifest icon file must exist: ${icon.src}`);
      const stats = fs.statSync(iconPath);
      assert.ok(stats.size > 0, `Icon file must not be empty: ${icon.src}`);
    }

    for (const shortcut of manifest.shortcuts) {
      if (shortcut.icons) {
        for (const icon of shortcut.icons) {
          const iconPath = path.join(process.cwd(), "public", icon.src.replace(/^\//, ""));
          assert.ok(fs.existsSync(iconPath), `Shortcut icon file must exist: ${icon.src}`);
        }
      }
    }
  });

  it("4. Keyboard and ARIA accessibility safeguards on core components and UI templates", () => {
    const compDir = path.join(process.cwd(), "src", "components");
    const files = fs.readdirSync(compDir);
    assert.ok(files.length >= 10);

    let foundAriaLabel = false;
    let foundAriaPressed = false;
    let foundAriaModal = false;
    let foundRoleRegion = false;

    for (const file of files) {
      if (!file.endsWith(".tsx")) continue;
      const content = fs.readFileSync(path.join(compDir, file), "utf8");
      if (content.includes("aria-label")) foundAriaLabel = true;
      if (content.includes("aria-pressed")) foundAriaPressed = true;
      if (content.includes("aria-modal")) foundAriaModal = true;
      if (content.includes('role="region"') || content.includes("role='region'")) foundRoleRegion = true;
    }

    assert.ok(foundAriaLabel, "Core components must utilize aria-label for accessibility");
    assert.ok(foundAriaPressed, "Core toggle components must utilize aria-pressed");
    assert.ok(foundAriaModal, "Modal components must utilize aria-modal");
    assert.ok(foundRoleRegion, "Analytics and summary panels must use role='region'");

    // Verify useFocusTrap hook exists
    const focusTrapPath = path.join(process.cwd(), "src", "hooks", "useFocusTrap.ts");
    assert.ok(fs.existsSync(focusTrapPath), "useFocusTrap accessibility hook must exist");
  });
});
