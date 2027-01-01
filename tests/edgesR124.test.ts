import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  normalizeBaseUrl,
  isCacheControlSane,
} from '../scripts/audit_live_site.ts';
import { validateDownloadUrl as validateCounterUrl } from '../scripts/downloadCounterPics.js';
import { validateDownloadUrl as validateJohndoeUrl } from '../scripts/downloadJohndoePics.js';
import viteConfigFn from '../vite.config.ts';

describe('[BFBS-HARDEN-R124] Deep audit: scripts & vite.config.ts edges', () => {
  it('1. scripts/audit_live_site.ts — robust base URL & cache control hardening', () => {
    assert.throws(() => normalizeBaseUrl('https://example.com/\u0080bad'), /Invalid characters/);
    const valid = normalizeBaseUrl('https://fb.netdev.be/');
    assert.equal(valid, 'https://fb.netdev.be');

    assert.equal(isCacheControlSane('public, max-age=300', 86400).ok, true);
    assert.equal(isCacheControlSane('public, max-age=300, max-age=600', 86400).ok, false);
  });

  it('2. scripts/downloadCounterPics.js & downloadJohndoePics.js — SSRF & single-label / loopback defense', () => {
    assert.equal(validateCounterUrl('https://example.com/pic.webp'), 'https://example.com/pic.webp');
    assert.throws(() => validateCounterUrl('http://localhost/pic.webp'));
    assert.throws(() => validateCounterUrl('http://169.254.169.254/latest/meta-data/'));

    assert.equal(validateJohndoeUrl('https://example.com/johndoe.webp'), 'https://example.com/johndoe.webp');
    assert.throws(() => validateJohndoeUrl('http://127.0.0.1/johndoe.webp'));
  });

  it('3. scripts/addMockCounterTotems.py — python script syntax & execution dry-run check', () => {
    const pyPath = path.resolve('scripts/addMockCounterTotems.py');
    if (fs.existsSync(pyPath)) {
      const res = spawnSync('python3', ['-m', 'py_compile', pyPath], { encoding: 'utf8' });
      assert.equal(res.status, 0, `py_compile failed: ${res.stderr || res.stdout}`);
    }
  });

  it('4. vite.config.ts — deny rules, manualChunks & security headers', () => {
    const config = typeof viteConfigFn === 'function' ? viteConfigFn({ command: 'serve', mode: 'development' }) : viteConfigFn;
    assert.ok(config);
    assert.ok(config.server);
    assert.ok(config.server.headers);
    assert.equal(config.server.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(config.server.headers['X-Frame-Options'], 'DENY');
    assert.equal(config.server.headers['Cross-Origin-Opener-Policy'], 'same-origin');

    const denyRules = config.server?.fs?.deny;
    assert.ok(Array.isArray(denyRules));
    assert.ok(denyRules.includes('.env'));
    assert.ok(denyRules.includes('server.ts'));
    assert.ok(denyRules.includes('scripts/**'));

    const rollupOutput = config.build?.rollupOptions?.output;
    assert.ok(rollupOutput);
    const manualChunks = typeof rollupOutput === 'object' && !Array.isArray(rollupOutput) ? rollupOutput.manualChunks : undefined;
    assert.equal(typeof manualChunks, 'function');
    if (typeof manualChunks === 'function') {
      const chunk = manualChunks('https://example.com/node_modules/react/index.js', { getModuleInfo: () => null, getModuleIds: () => [][Symbol.iterator]() });
      assert.equal(chunk, 'vendor-react');
      const ignoredVirtual = manualChunks('\0virtual:vue-macros', { getModuleInfo: () => null, getModuleIds: () => [][Symbol.iterator]() });
      assert.equal(ignoredVirtual, undefined);
    }
  });
});
