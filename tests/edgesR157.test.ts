import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  normalizeBaseUrl,
  clampTimeoutMs,
} from '../scripts/audit_live_site.ts';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

const serverModule = await import('../server.ts');
const { app, isTrustedFastlyProxyIp, getClientIp, resetServerStateForTesting } = serverModule;

describe('[BFBS-HARDEN-R157] Offline tests: scripts, manifest & security header edges', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    resetServerStateForTesting();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  describe('1. Scripts Helper & Security Edges (audit_live_site.ts)', () => {
    it('normalizeBaseUrl accepts valid http/https URLs and rejects unsafe or malformed ones', () => {
      assert.equal(normalizeBaseUrl('https://fb.netdev.be/'), 'https://fb.netdev.be');
      assert.equal(normalizeBaseUrl('http://localhost:3000'), 'http://localhost:3000');
      assert.throws(() => normalizeBaseUrl(''), /must be a non-empty/);
      assert.throws(() => normalizeBaseUrl('https://user:pass@fb.netdev.be'), /Credentials are not allowed/);
      assert.throws(() => normalizeBaseUrl('https://fb.netdev.be?q=1'), /must not include query parameters/);
      assert.throws(() => normalizeBaseUrl('ftp://fb.netdev.be'), /Unsupported protocol/);
    });

    it('clampTimeoutMs handles invalid and boundary timeout values correctly', () => {
      assert.equal(clampTimeoutMs(5000), 5000);
      assert.equal(clampTimeoutMs(-100), 10000); // fallback default
      assert.equal(clampTimeoutMs(99999), 30000); // capped at max
      assert.equal(clampTimeoutMs(500), 1000); // floored at min
    });
  });

  describe('2. Public Manifest & Security Metadata Edges', () => {
    it('public/manifest.webmanifest defines required PWA identity and shortcuts', () => {
      const manifestPath = path.join(process.cwd(), 'public', 'manifest.webmanifest');
      assert.ok(fs.existsSync(manifestPath));
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      assert.equal(manifest.display, 'standalone');
      assert.equal(manifest.start_url, '/');
      assert.ok(manifest.name.length > 0);
      assert.ok(manifest.short_name.length > 0);
      assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
      assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 2);
    });

    it('public/.well-known/security.txt defines contact and policy directives', () => {
      const secPath = path.join(process.cwd(), 'public', '.well-known', 'security.txt');
      assert.ok(fs.existsSync(secPath));
      const content = fs.readFileSync(secPath, 'utf8');
      assert.match(content, /Contact:/);
      assert.match(content, /Expires:/);
      assert.match(content, /Preferred-Languages:/);
      assert.match(content, /Policy:/);
    });

    it('public/robots.txt restricts administrative endpoints', () => {
      const robotsPath = path.join(process.cwd(), 'public', 'robots.txt');
      assert.ok(fs.existsSync(robotsPath));
      const content = fs.readFileSync(robotsPath, 'utf8');
      assert.match(content, /Disallow: \/api\/admin\//);
    });
  });

  describe('3. Server Security Headers & Method Enforcement Edges', () => {
    it('rejects forbidden HTTP methods with 405 Method Not Allowed and cache-store header', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`, { method: 'PUT' });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(res.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');
      const body = await res.json();
      assert.equal(body.error, 'Method Not Allowed');
    });

    it('enforces strict security headers on all responses including errors', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`, { method: 'DELETE' });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.ok(res.headers.get('content-security-policy'));
    });

    it('validates Fastly proxy IP ranges and client IP extraction correctly', () => {
      assert.equal(isTrustedFastlyProxyIp('23.235.32.10'), true);
      assert.equal(isTrustedFastlyProxyIp('192.0.2.1'), false);
      assert.equal(isTrustedFastlyProxyIp('not-an-ip'), false);

      const reqWithXff = {
        headers: { 'x-forwarded-for': '198.51.100.99, 151.101.2.132' },
        socket: { remoteAddress: '151.101.2.132' },
      };
      assert.equal(getClientIp(reqWithXff as any), '198.51.100.99');
    });
  });
});
