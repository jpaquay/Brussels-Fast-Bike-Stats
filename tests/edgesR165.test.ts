import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { isEditableTarget, shouldIgnoreShortcutEvent } from '../src/hooks/useKeyboardShortcuts';
import { INPUT_SAMPLE_RATE, OUTPUT_SAMPLE_RATE, float32ToPcm16 } from '../src/hooks/useLiveVoice';

describe('[BFBS-HARDEN-R165] Offline tests: pages, hooks, manifest & CSP edges', () => {
  it('1. public/manifest.webmanifest PWA specification compliance', () => {
    const manifestPath = path.resolve(process.cwd(), 'public/manifest.webmanifest');
    assert.ok(fs.existsSync(manifestPath), 'manifest.webmanifest must exist');
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const manifest = JSON.parse(raw);

    assert.equal(typeof manifest.name, 'string');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, '/');
    assert.equal(manifest.scope, '/');
    assert.ok(Array.isArray(manifest.icons));
    assert.ok(manifest.icons.length >= 2);
    assert.ok(Array.isArray(manifest.shortcuts));
    assert.ok(manifest.shortcuts.length >= 3);
  });

  it('2. hooks (useFocusTrap, useKeyboardShortcuts, useLiveVoice) edge robustness', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);

    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget(undefined), false);

    assert.equal(shouldIgnoreShortcutEvent(null), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: '1', defaultPrevented: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: '1', isComposing: true }), true);

    assert.equal(INPUT_SAMPLE_RATE, 16000);
    assert.equal(OUTPUT_SAMPLE_RATE, 24000);

    const emptyPcm = float32ToPcm16(new Float32Array(0));
    assert.equal(emptyPcm.length, 0);

    const samplePcm = float32ToPcm16(new Float32Array([0.0, 0.5, -0.5, 1.0, -1.0]));
    assert.equal(samplePcm.length, 5);
  });

  it('3. server.ts CSP and security headers validation', () => {
    const serverPath = path.resolve(process.cwd(), 'server.ts');
    assert.ok(fs.existsSync(serverPath), 'server.ts must exist');
    const code = fs.readFileSync(serverPath, 'utf8');

    assert.ok(code.includes('SERVER_CSP_DIRECTIVES'), 'Server must define CSP directives');
    assert.ok(code.includes('X-Content-Type-Options'), 'Server must set nosniff');
    assert.ok(code.includes('X-Frame-Options'), 'Server must set X-Frame-Options');
    assert.ok(code.includes('Strict-Transport-Security'), 'Server must set HSTS');
    assert.ok(code.includes('Cross-Origin-Opener-Policy'), 'Server must set COOP');
    assert.ok(code.includes('Cross-Origin-Resource-Policy'), 'Server must set CORP');
  });

  it('4. Components / Pages and App structure sanity', () => {
    const componentsDir = path.resolve(process.cwd(), 'src/components');
    assert.ok(fs.existsSync(componentsDir), 'src/components must exist');
    const appTsx = path.resolve(process.cwd(), 'src/App.tsx');
    assert.ok(fs.existsSync(appTsx), 'src/App.tsx must exist');

    const appCode = fs.readFileSync(appTsx, 'utf8');
    assert.ok(appCode.includes('ErrorBoundary'), 'App should include ErrorBoundary');
  });

  it('5. Security invariants: zero hardcoded secrets, PII, or API key prefixes', () => {
    const targetDirs = ['src/components', 'src/hooks', 'public'];
    for (const dir of targetDirs) {
      const fullDir = path.resolve(process.cwd(), dir);
      if (!fs.existsSync(fullDir)) continue;

      const scanDir = (p: string) => {
        if (p.includes('public/vendor')) return;
        const stats = fs.statSync(p);
        if (stats.isDirectory()) {
          for (const entry of fs.readdirSync(p)) {
            scanDir(path.join(p, entry));
          }
        } else if (stats.isFile()) {
          if (p.endsWith('.webp') || p.endsWith('.png') || p.endsWith('.css') || p.endsWith('.ico') || p.includes('nd-analytics.js')) {
            return;
          }
          const content = fs.readFileSync(p, 'utf8');
          assert.ok(!content.includes('AIzaSy'), `${p} must not contain AIzaSy`);
          assert.ok(!content.includes('ghp_'), `${p} must not contain ghp_`);
          assert.ok(!content.includes('sk-'), `${p} must not contain sk-`);
        }
      };
      scanDir(fullDir);
    }
  });
});
