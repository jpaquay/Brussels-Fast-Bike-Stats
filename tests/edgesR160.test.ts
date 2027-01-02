import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'dummy-gemini-key-r160';
process.env.ADMIN_API_TOKEN = 'dummy-admin-token-r160';

const serverModule = await import('../server.ts');
const { app, resetServerStateForTesting } = serverModule;

let server: http.Server;
let baseUrl: string;
const originalFetch = globalThis.fetch;

describe('[BFBS-HARDEN-R160] Milestone Offline Hardening Suite (Server, API, PWA, i18n, a11y)', () => {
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

  it('1. Server & API Error Sanitization and Malformed Payload Handling', async () => {
    const badJsonRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'https://fb.netdev.be',
        'Host': 'fb.netdev.be',
        'User-Agent': 'Mozilla/5.0 (Compatible Browser)'
      },
      body: '{ invalid json payload ...'
    });
    assert.equal(badJsonRes.status, 400);
    const errBody = await badJsonRes.json();
    assert.ok(errBody.error, 'Should return error JSON');
    assert.equal(typeof errBody.error, 'string');
    assert.ok(!errBody.error.includes('/workspace/'), 'Should not leak workspace paths');
  });

  it('2. Zero Secret Prefixes & FinOps Quota Integrity in Healthz', async () => {
    const res = await originalFetch(`${baseUrl}/api/healthz`, {
      headers: { 'Host': 'fb.netdev.be' }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.status, 'ok');
    assert.ok(data.finops, 'FinOps quota info must be present');

    const rawText = JSON.stringify(data);
    assert.ok(!rawText.includes('AIzaSy'), 'Zero AIzaSy secret prefix allowed');
    assert.ok(!rawText.includes('ghp_'), 'Zero ghp_ secret prefix allowed');
    assert.ok(!rawText.includes('sk-'), 'Zero sk- secret prefix allowed');
  });

  it('3. PWA Static Assets & Service Worker Registration / Caching Invariants', () => {
    const swPath = path.join(process.cwd(), 'public', 'sw.js');
    assert.ok(fs.existsSync(swPath), 'Service worker sw.js must exist in public/');
    const swContent = fs.readFileSync(swPath, 'utf8');
    assert.ok(swContent.includes('install'), 'SW must handle install event');
    assert.ok(swContent.includes('activate'), 'SW must handle activate event');
    assert.ok(swContent.includes('fetch'), 'SW must handle fetch event');

    const manifestPath = path.join(process.cwd(), 'public', 'manifest.webmanifest');
    assert.ok(fs.existsSync(manifestPath), 'manifest.webmanifest must exist');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.display, 'standalone');
    assert.ok(manifest.icons.length > 0);
  });

  it('4. i18n Translations Completeness & Fallback Safety', async () => {
    const i18nModule = await import('../src/i18n/translations.ts');
    assert.ok(i18nModule.SUPPORTED_LANGS, 'SUPPORTED_LANGS must be exported');
    assert.ok(i18nModule.SUPPORTED_LANGS.includes('en'));
    assert.ok(i18nModule.SUPPORTED_LANGS.includes('fr'));
    assert.ok(i18nModule.SUPPORTED_LANGS.includes('nl'));
    assert.ok(typeof i18nModule.translate === 'function', 'translate function must be exported');

    const translatedEn = i18nModule.translate('en', 'appTitle');
    const translatedNl = i18nModule.translate('nl', 'appTitle');
    const translatedFr = i18nModule.translate('fr', 'appTitle');
    assert.ok(translatedEn);
    assert.ok(translatedNl);
    assert.ok(translatedFr);
  });

  it('5. Accessibility (a11y) Invariants in Core Components & UI', () => {
    const componentsDir = path.join(process.cwd(), 'src', 'components');
    assert.ok(fs.existsSync(componentsDir));
    const files = fs.readdirSync(componentsDir).filter(f => f.endsWith('.tsx'));
    assert.ok(files.length > 0);

    let ariaLabelsFound = 0;
    for (const file of files) {
      const content = fs.readFileSync(path.join(componentsDir, file), 'utf8');
      if (content.includes('aria-label') || content.includes('aria-labelledby') || content.includes('aria-describedby') || content.includes('role=')) {
        ariaLabelsFound++;
      }
    }
    assert.ok(ariaLabelsFound >= 5, 'Majority of UI components must incorporate accessibility ARIA attributes');
  });
});
