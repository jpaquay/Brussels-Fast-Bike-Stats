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

describe('[BFBS-HARDEN-R134] Offline tests: scripts & vite.config.ts edges', () => {
  it('1. vite.config.ts manualChunks and security header robustness', () => {
    assert.equal(typeof viteConfigFn, 'function');
    const config = viteConfigFn({ command: 'build', mode: 'production' });
    assert.ok(config);
    assert.equal(config.server?.headers?.['X-Content-Type-Options'], 'nosniff');
    assert.equal(config.server?.headers?.['Cross-Origin-Opener-Policy'], 'same-origin');
    assert.ok(config.build);
  });

  it('2. scripts/audit_live_site.ts advanced URL and Cache-Control rules', () => {
    assert.equal(normalizeBaseUrl('https://example.invalid/'), 'https://example.invalid');
    assert.equal(isCacheControlSane('public, max-age=60', 120).ok, true);
    assert.equal(isCacheControlSane('private, max-age=9999999', 120).ok, false);
  });

  it('3. scripts/downloadCounterPics.js & downloadJohndoePics.js strict SSRF and TLD blocklist', () => {
    const validUrl = 'https://images.unsplash.com/photo-1507035895480-2b3156c31fc8?auto=format';
    assert.equal(typeof validateCounterUrl(validUrl), 'string');
    assert.equal(typeof validateJohndoeUrl(validUrl), 'string');

    const blockedUrls = [
      'https://[::1]/image.jpg',
      'https://localhost/image.jpg',
      'https://example.test/image.jpg',
      'https://example.invalid/image.jpg',
      'https://example.example/image.jpg',
    ];
    for (const url of blockedUrls) {
      assert.throws(() => validateCounterUrl(url), /Refusing|Invalid/i);
      assert.throws(() => validateJohndoeUrl(url), /Refusing|Invalid/i);
    }
  });

  it('4. scripts/addMockCounterTotems.py compiles successfully', () => {
    const pyPath = path.resolve(process.cwd(), 'scripts', 'addMockCounterTotems.py');
    assert.equal(fs.existsSync(pyPath), true);
    const result = spawnSync('python3', ['-m', 'py_compile', pyPath], { encoding: 'utf-8' });
    assert.equal(result.status, 0);
  });
});
