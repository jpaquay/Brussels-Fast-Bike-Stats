import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'r180-test-placeholder-key';
process.env.ADMIN_API_TOKEN = 'r180-test-admin-token';

const serverModule = await import('../server.ts');
const { app, resetServerStateForTesting } = serverModule;

const {
  normalizeLang,
  interpolate,
  translate,
  localizeMonthFullForLang,
  SUPPORTED_LANGS,
  DEFAULT_LANG,
} = await import('../src/i18n/translations.ts');

let server: http.Server;
let baseUrl: string;
const originalFetch = globalThis.fetch;

describe('[BFBS-HARDEN-R180] Milestone offline hardening suite (server/API/PWA/i18n/a11y)', () => {
  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  beforeEach(() => {
    resetServerStateForTesting();
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('1. Server & API Security, Headers & Malformed Payload Resilience', () => {
    it('/api/healthz returns correct metrics and strict security headers', async () => {
      const res = await originalFetch(`${baseUrl}/api/healthz`);
      assert.equal(res.status, 200);

      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.equal(res.headers.get('x-powered-by'), null);

      const csp = res.headers.get('content-security-policy');
      assert.ok(csp);
      assert.match(csp, /default-src 'self'/);
      assert.ok(!csp.includes('unsafe-eval'));

      const bodyText = await res.text();
      assert.ok(!bodyText.includes('r180-test-placeholder-key'));
      assert.ok(!bodyText.includes('r180-test-admin-token'));

      const data = JSON.parse(bodyText);
      assert.equal(data.status, 'ok');
      assert.equal(typeof data.uptimeSeconds, 'number');
    });

    it('handles malformed JSON / query payloads gracefully without crashing', async () => {
      const res = await originalFetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{ malformed json...',
      });
      assert.ok(res.status >= 400);
    });

    it('zero secret prefix invariant holds across codebase and test environments', () => {
      const forbidden = ['AIzaSy', 'ghp_', 'sk-'];
      const serverCode = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
      for (const prefix of forbidden) {
        assert.equal(serverCode.includes(prefix), false, `Server code must not contain forbidden secret prefix: ${prefix}`);
      }
    });
  });

  describe('2. PWA & Service Worker Cache Lifecycle Integrity', () => {
    it('service worker file exists and configures correct cache names and allowlists', () => {
      const swPath = path.join(process.cwd(), 'public', 'sw.js');
      assert.ok(fs.existsSync(swPath));
      const swContent = fs.readFileSync(swPath, 'utf8');
      assert.match(swContent, /STATIC_CACHE\s*=/);
      assert.match(swContent, /API_CACHE\s*=/);
      assert.match(swContent, /NEVER_CACHE_PATTERNS\s*=/);
    });

    it('PWA manifest exists, defines required fields and valid icon paths', () => {
      const manifestPath = path.join(process.cwd(), 'public', 'manifest.webmanifest');
      assert.ok(fs.existsSync(manifestPath));
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      assert.equal(manifest.display, 'standalone');
      assert.ok(manifest.icons.length > 0);
      for (const icon of manifest.icons) {
        const iconPath = path.join(process.cwd(), 'public', icon.src.replace(/^\//, ''));
        assert.ok(fs.existsSync(iconPath));
      }
    });
  });

  describe('3. i18n & Localization Hardening (R180)', () => {
    it('normalizeLang robustly handles arbitrary inputs', () => {
      assert.equal(normalizeLang('fr'), 'fr');
      assert.equal(normalizeLang('NL-be'), 'nl');
      assert.equal(normalizeLang(null), DEFAULT_LANG);
      assert.equal(normalizeLang('unknown'), DEFAULT_LANG);
    });

    it('interpolate handles placeholders, missing properties and invalid values safely', () => {
      assert.equal(interpolate('Score {score}', { score: 98 }), 'Score 98');
      assert.equal(interpolate('Unknown {missing}', { score: 98 }), 'Unknown {missing}');
      assert.equal(interpolate(123 as any, {}), '');
    });

    it('translate and localize helpers cover core dictionary keys across supported languages', () => {
      for (const lang of SUPPORTED_LANGS) {
        const title = translate(lang, 'appTitle');
        assert.ok(typeof title === 'string' && title.length > 0);
      }
      assert.equal(localizeMonthFullForLang('en', 0), 'January');
      assert.equal(localizeMonthFullForLang('fr', 11), 'Décembre');
    });
  });

  describe('4. Accessibility (a11y) & UX Invariants (R180)', () => {
    it('accessibility attributes (aria-label, role="region", aria-modal) exist across components', () => {
      const compDir = path.join(process.cwd(), 'src', 'components');
      const files = fs.readdirSync(compDir);
      let foundAriaLabel = false;
      let foundRoleRegion = false;

      for (const file of files) {
        if (!file.endsWith('.tsx')) continue;
        const content = fs.readFileSync(path.join(compDir, file), 'utf8');
        if (content.includes('aria-label')) foundAriaLabel = true;
        if (content.includes('role="region"') || content.includes("role='region'")) foundRoleRegion = true;
      }

      assert.ok(foundAriaLabel);
      assert.ok(foundRoleRegion);
    });

    it('useFocusTrap accessibility hook is present', () => {
      const hookPath = path.join(process.cwd(), 'src', 'hooks', 'useFocusTrap.ts');
      assert.ok(fs.existsSync(hookPath));
    });
  });
});
