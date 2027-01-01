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

describe('[BFBS-HARDEN-R139] Offline tests: scripts & vite.config.ts edges', () => {
  it('1. vite.config.ts structural, security headers, manualChunks & fs.deny robustness', () => {
    assert.equal(typeof viteConfigFn, 'function');
    const config = viteConfigFn({ command: 'build', mode: 'production' });
    assert.ok(config);
    assert.equal(config.server?.cors, false);
    assert.equal(config.server?.headers?.['X-Content-Type-Options'], 'nosniff');
    assert.equal(config.server?.headers?.['X-Frame-Options'], 'DENY');
    assert.equal(config.server?.headers?.['Cross-Origin-Opener-Policy'], 'same-origin');
    assert.equal(config.preview?.headers?.['X-Content-Type-Options'], 'nosniff');
    assert.ok(config.build?.rollupOptions?.output);

    const manualChunks = (config.build?.rollupOptions?.output as any).manualChunks;
    assert.equal(typeof manualChunks, 'function');

    // Test manualChunks chunking logic with mock node_modules paths
    assert.equal(manualChunks('/workspace/node_modules/react/index.js'), 'vendor-react');
    assert.equal(manualChunks('/workspace/node_modules/react-dom/index.js'), 'vendor-react');
    assert.equal(manualChunks('/workspace/node_modules/leaflet/dist/leaflet.js'), 'vendor-maps');
    assert.equal(manualChunks('/workspace/node_modules/recharts/es6/index.js'), 'vendor-charts');
    assert.equal(manualChunks('/workspace/node_modules/react-markdown/index.js'), 'vendor-markdown');
    assert.equal(manualChunks('/workspace/node_modules/motion/dist/index.js'), 'vendor-motion');
    assert.equal(manualChunks('/workspace/node_modules/lodash/lodash.js'), undefined);
    assert.equal(manualChunks('\0virtual:module'), undefined);
    assert.equal(manualChunks(12345 as any), undefined);

    // Verify fs.deny contains core secret and deny patterns
    const denyList = config.server?.fs?.deny;
    assert.ok(Array.isArray(denyList));
    assert.ok(denyList.includes('.env'));
    assert.ok(denyList.includes('**/.git'));
    assert.ok(denyList.includes('tests/**'));
    assert.ok(denyList.includes('scripts/**'));
  });

  it('2. scripts/audit_live_site.ts advanced URL normalization and Cache-Control evaluation', () => {
    assert.equal(normalizeBaseUrl('https://fb.netdev.be/'), 'https://fb.netdev.be');
    assert.equal(normalizeBaseUrl('https://example.invalid'), 'https://example.invalid');

    const cacheRes1 = isCacheControlSane('public, max-age=60', 120);
    assert.equal(cacheRes1.ok, true);

    const cacheRes2 = isCacheControlSane('public, max-age=999999', 120);
    assert.equal(cacheRes2.ok, false);
  });

  it('3. scripts/downloadCounterPics.js & downloadJohndoePics.js strict SSRF guardrails', () => {
    const validUrl = 'https://images.unsplash.com/photo-1507035895480-2b3156c31fc8?auto=format';
    assert.equal(typeof validateCounterUrl(validUrl), 'string');
    assert.equal(typeof validateJohndoeUrl(validUrl), 'string');

    const blockedUrls = [
      'https://[::1]/image.jpg',
      'https://localhost/image.jpg',
      'https://127.0.0.1/image.jpg',
      'https://10.0.0.1/image.jpg',
      'https://192.168.1.1/image.jpg',
      'https://example.test/image.jpg',
      'https://example.invalid/image.jpg',
      'https://example.example/image.jpg',
    ];
    for (const url of blockedUrls) {
      assert.throws(() => validateCounterUrl(url), /Refusing|Invalid/i);
      assert.throws(() => validateJohndoeUrl(url), /Refusing|Invalid/i);
    }
  });

  it('4. scripts/addMockCounterTotems.py syntax and compile validation', () => {
    const pyPath = path.resolve(process.cwd(), 'scripts', 'addMockCounterTotems.py');
    assert.equal(fs.existsSync(pyPath), true);
    const result = spawnSync('python3', ['-m', 'py_compile', pyPath], { encoding: 'utf-8' });
    assert.equal(result.status, 0);
  });
});
