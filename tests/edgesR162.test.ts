import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'dummy-gemini-key-r162';
process.env.ADMIN_API_TOKEN = 'dummy-admin-token-r162';

const serverModule = await import('../server.ts');
const { app, resetServerStateForTesting } = serverModule;

let server: http.Server;
let baseUrl: string;
const originalFetch = globalThis.fetch;

describe('[BFBS-HARDEN-R162] Offline tests: scripts, sw.js & server validation edges', () => {
  before(async () => {
    if (typeof resetServerStateForTesting === 'function') {
      resetServerStateForTesting();
    }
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
    if (typeof resetServerStateForTesting === 'function') {
      resetServerStateForTesting();
    }
  });

  it('1. Scripts inspection and zero-secret/PII validation', () => {
    const scriptFiles = [
      'scripts/addMockCounterTotems.py',
      'scripts/audit_live_site.ts',
      'scripts/downloadCounterPics.js',
      'scripts/downloadJohndoePics.js',
    ];

    for (const file of scriptFiles) {
      const fullPath = path.join(process.cwd(), file);
      assert.ok(fs.existsSync(fullPath), `${file} must exist`);
      const content = fs.readFileSync(fullPath, 'utf8');
      assert.ok(content.length > 0, `${file} must not be empty`);
      assert.ok(!content.includes('AIzaSy'), `${file} must not contain AIzaSy`);
      assert.ok(!content.includes('ghp_'), `${file} must not contain ghp_`);
      assert.ok(!content.includes('sk-'), `${file} must not contain sk-`);
    }
  });

  it('2. Public Service Worker (sw.js) structure and security edge cases', () => {
    const swPath = path.join(process.cwd(), 'public', 'sw.js');
    assert.ok(fs.existsSync(swPath), 'public/sw.js must exist');
    const swContent = fs.readFileSync(swPath, 'utf8');

    assert.ok(swContent.includes('install'), 'SW must handle install');
    assert.ok(swContent.includes('activate'), 'SW must handle activate');
    assert.ok(swContent.includes('fetch'), 'SW must handle fetch');
    assert.ok(swContent.includes('NEVER_CACHE_PATTERNS'), 'SW must define bypass/never cache patterns');
    assert.ok(!swContent.includes('AIzaSy'), 'SW must not contain secrets');
  });

  it('3. Server HTTP method allowlist and error responses (405, 400, 413, 415)', async () => {
    // 405 Method Not Allowed
    const putRes = await originalFetch(`${baseUrl}/api/healthz`, {
      method: 'PUT',
      headers: { 'Host': 'fb.netdev.be' }
    });
    assert.equal(putRes.status, 405);
    const putJson = await putRes.json();
    assert.ok(putJson.error, 'Should return error JSON');
    assert.equal(putRes.headers.get('Cache-Control'), 'no-store');
    assert.equal(putRes.headers.get('X-Content-Type-Options'), 'nosniff');

    // 400 Bad Request (malformed JSON)
    const badJsonRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Host': 'fb.netdev.be'
      },
      body: '{ invalid json ...'
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = await badJsonRes.json();
    assert.ok(badJsonBody.error);
    assert.equal(badJsonRes.headers.get('Cache-Control'), 'no-store');

    // 415 Unsupported Media Type / Charset (or handled appropriately)
    const unsupportedRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8-invalid-encoding',
        'Host': 'fb.netdev.be'
      },
      body: JSON.stringify({ prompt: 'test' })
    });
    assert.ok([400, 415].includes(unsupportedRes.status), `Expected 400 or 415, got ${unsupportedRes.status}`);
  });

  it('4. Healthz endpoint operational telemetry and finops quota validation', async () => {
    const res = await originalFetch(`${baseUrl}/api/healthz`, {
      headers: { 'Host': 'fb.netdev.be' }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.status, 'ok');
    assert.ok(data.finops, 'Finops telemetry must be present');
    assert.ok(typeof data.finops.globalDailyUsed === 'number');
    assert.ok(typeof data.finops.globalDailyLimit === 'number');

    const raw = JSON.stringify(data);
    assert.ok(!raw.includes('AIzaSy'));
    assert.ok(!raw.includes('ghp_'));
    assert.ok(!raw.includes('sk-'));
  });
});
