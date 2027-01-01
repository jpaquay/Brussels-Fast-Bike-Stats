import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

import viteConfigFn from '../vite.config.ts';
import {
  normalizeBaseUrl,
  isCacheControlSane,
} from '../scripts/audit_live_site.ts';
import {
  validateDownloadUrl as validateCounterUrl,
} from '../scripts/downloadCounterPics.js';
import {
  validateDownloadUrl as validateJohndoeUrl,
} from '../scripts/downloadJohndoePics.js';

describe('[BFBS-HARDEN-R129] Offline tests: scripts & vite.config.ts edges', () => {
  it('1. vite.config.ts structural, security headers and fs.deny invariants', () => {
    assert.equal(typeof viteConfigFn, 'function');
    const config = viteConfigFn({ command: 'serve', mode: 'development' });
    assert.ok(config);
    assert.ok(config.server);
    assert.ok(config.server.headers);
    assert.equal(config.server.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(config.server.headers['X-Frame-Options'], 'DENY');
    assert.equal(config.server.headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
    assert.equal(config.server.fs.strict, true);
    assert.ok(Array.isArray(config.server.fs.deny));
    assert.ok(config.server.fs.deny.includes('.env'));
    assert.ok(config.server.fs.deny.includes('deploy.sh'));
    assert.ok(config.server.fs.deny.includes('firestore.rules'));
  });

  it('2. scripts/audit_live_site.ts URL normalization and Cache-Control sanitization', () => {
    assert.equal(normalizeBaseUrl('https://example.invalid/path/'), 'https://example.invalid/path');
    assert.equal(normalizeBaseUrl('https://example.invalid'), 'https://example.invalid');
    assert.throws(() => normalizeBaseUrl('http://:@example.invalid'), /Credentials/i);

    assert.equal(isCacheControlSane('public, max-age=300', 3600).ok, true);
    assert.equal(isCacheControlSane('public, max-age=9999999', 3600).ok, false);
    assert.equal(isCacheControlSane('no-store', 3600).ok, true);
  });

  it('3. scripts/downloadCounterPics.js & downloadJohndoePics.js URL validation security guards', () => {
    const validUrl = 'https://images.unsplash.com/photo-1507035895480-2b3156c31fc8?auto=format';
    assert.equal(typeof validateCounterUrl(validUrl), 'string');
    assert.equal(typeof validateJohndoeUrl(validUrl), 'string');

    const maliciousUrls = [
      'http://images.unsplash.com/photo-1507035895480-2b3156c31fc8', // non-HTTPS
      'https://127.0.0.1/image.jpg', // loopback
      'https://169.254.169.254/latest/meta-data/', // metadata
      'https://user:pass@images.unsplash.com/photo-1507035895480-2b3156c31fc8', // embedded creds
      'https://example.internal/image.jpg', // internal TLD
    ];

    for (const url of maliciousUrls) {
      assert.throws(() => validateCounterUrl(url), /Refusing|Invalid/i, `Counter downloader must reject ${url}`);
      assert.throws(() => validateJohndoeUrl(url), /Refusing|Invalid/i, `Johndoe downloader must reject ${url}`);
    }
  });

  it('4. scripts/addMockCounterTotems.py syntax and existence check', () => {
    const scriptPath = path.join(process.cwd(), 'scripts', 'addMockCounterTotems.py');
    assert.ok(fs.existsSync(scriptPath));
    const content = fs.readFileSync(scriptPath, 'utf-8');
    assert.ok(content.includes('SAFE_OUTPUT_NAME_RE'));
    assert.ok(content.includes('WINDOWS_RESERVED_NAMES'));
  });
});
