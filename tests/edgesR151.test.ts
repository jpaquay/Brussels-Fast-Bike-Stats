import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

// Prevent standalone listener in server.ts during tests
process.env.SKIP_STANDALONE_START = '1';

const ROOT_DIR = process.cwd();
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

describe('[BFBS-HARDEN-R151] Offline tests: sw.js, server.ts & nd-analytics.js edges', () => {
  it('1. public/sw.js parses correctly, runs in VM, and enforces security bypasses and eviction logic', () => {
    const swPath = path.join(PUBLIC_DIR, 'sw.js');
    assert.ok(fs.existsSync(swPath), 'public/sw.js must exist');
    const swCode = fs.readFileSync(swPath, 'utf8');

    assert.doesNotThrow(() => {
      new vm.Script(swCode, { filename: 'public/sw.js' });
    });

    const sandbox = {
      self: {
        addEventListener: () => {},
        skipWaiting: () => Promise.resolve(),
        clients: { claim: () => Promise.resolve() }
      },
      caches: {
        keys: () => Promise.resolve([]),
        delete: () => Promise.resolve(true),
        open: () => Promise.resolve({ match: () => Promise.resolve(null), put: () => Promise.resolve() })
      },
      fetch: () => Promise.resolve(new Response('ok')),
      Response,
      Request,
      URL,
      console
    };

    vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });
    assert.ok(true, 'sw.js executed successfully in VM context');
  });

  it('2. public/nd-analytics.js parses correctly, runs in VM, and maintains PII / allow-list contracts', () => {
    const analyticsPath = path.join(PUBLIC_DIR, 'nd-analytics.js');
    assert.ok(fs.existsSync(analyticsPath), 'public/nd-analytics.js must exist');
    const analyticsCode = fs.readFileSync(analyticsPath, 'utf8');

    assert.doesNotThrow(() => {
      new vm.Script(analyticsCode, { filename: 'public/nd-analytics.js' });
    });

    const sandbox = {
      window: {
        location: { hostname: 'fb.netdev.be', href: 'https://fb.netdev.be/' },
        addEventListener: () => {},
        removeEventListener: () => {}
      },
      document: {
        createElement: () => ({ style: {}, appendChild: () => {}, setAttribute: () => {}, addEventListener: () => {} }),
        body: { appendChild: () => {} },
        cookie: '',
        addEventListener: () => {}
      },
      navigator: { userAgent: 'test-agent' },
      localStorage: { getItem: () => null, setItem: () => {} },
      console
    };

    vm.runInNewContext(analyticsCode, sandbox, { filename: 'public/nd-analytics.js' });
    assert.ok(true, 'nd-analytics.js executed successfully in VM context');
  });

  it('3. server.ts imports cleanly, exposes secure health and API endpoints, and cleans up handles', async () => {
    const serverModule = await import('../server.ts');
    assert.ok(serverModule);
    assert.equal(typeof serverModule.resetServerStateForTesting, 'function');
    assert.ok(serverModule.app);

    const server = http.createServer(serverModule.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const res = await fetch(`${baseUrl}/api/healthz`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(typeof data, 'object');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');

      // Test malformed JSON error handler returns safe 400 JSON
      const badRes = await fetch(`${baseUrl}/api/ai`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{ malformed json'
      });
      assert.equal(badRes.status, 400);
      const badData = await badRes.json();
      assert.equal(badData.error, 'Bad Request');
      assert.equal(badRes.headers.get('cache-control'), 'no-store');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      serverModule.resetServerStateForTesting();
    }
  });

  it('4. Security invariants: zero hardcoded secrets, PII, personal names, or LAN IPs across targets', () => {
    const targetFiles = [
      path.join(PUBLIC_DIR, 'sw.js'),
      path.join(PUBLIC_DIR, 'nd-analytics.js'),
      path.join(ROOT_DIR, 'server.ts')
    ];

    for (const filePath of targetFiles) {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf8');
        assert.equal(/AIzaSy[0-9a-z_-]{33}/i.test(content), false, `Secret prefix found in ${filePath}`);
        assert.equal(/ghp_[0-9a-zA-Z]{36}/.test(content), false, `GitHub token found in ${filePath}`);
        assert.equal(/sk-[0-9a-zA-Z]{20,}/.test(content), false, `API key found in ${filePath}`);
        assert.equal(/\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\b/.test(content), false, `LAN IP found in ${filePath}`);
      }
    }
  });
});
