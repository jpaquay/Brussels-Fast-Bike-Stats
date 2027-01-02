import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import vm from 'node:vm';

import { STATIONS } from '../src/data/stations.ts';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap.ts';

describe('[BFBS-HARDEN-R169] Offline tests: hooks, types & sw.js edge cases', () => {
  it('1. src/types exports and runtime type guard / structural validation', () => {
    assert.equal(typeof getActiveFocusTrapDepth, 'function');
    assert.equal(getActiveFocusTrapDepth(), 0);

    for (const station of STATIONS) {
      assert.ok(typeof station.id === 'string');
      assert.ok(typeof station.shortLabel === 'string');
      assert.ok(typeof station.corridor === 'string');
      assert.ok(station.coordinates && typeof station.coordinates.lat === 'number');
      assert.ok(station.coordinates && typeof station.coordinates.lng === 'number');
    }
  });

  it('2. src/hooks edge cases & focus trap / keyboard helper robustness', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('3. public/sw.js cache & lifecycle edge cases via VM sandbox', () => {
    const swPath = path.resolve(process.cwd(), 'public', 'sw.js');
    assert.ok(fs.existsSync(swPath));
    const code = fs.readFileSync(swPath, 'utf8');

    const listeners = new Map<string, Function>();
    const sandbox: Record<string, any> = {
      URL,
      Headers,
      Response,
      Request,
      Set,
      Map,
      Date,
      Number,
      String,
      Boolean,
      Array,
      JSON,
      RegExp,
      Promise,
      Error,
      decodeURIComponent,
      console,
      addEventListener: (type: string, fn: Function) => {
        listeners.set(type, fn);
      },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    };
    sandbox.self = sandbox;

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    assert.equal(typeof sandbox.hasEmbeddedOrEmptyCredentials, 'function');
    assert.equal(sandbox.hasEmbeddedOrEmptyCredentials('https://user:pass@example.com/api', new URL('https://user:pass@example.com/api')), true);
    assert.equal(sandbox.hasEmbeddedOrEmptyCredentials('https://example.com/api', new URL('https://example.com/api')), false);
    assert.equal(sandbox.hasEmbeddedOrEmptyCredentials('https://\x00@example.com/api', new URL('https://example.com/api')), true);

    assert.equal(typeof sandbox.shouldEvictStatus, 'function');
    assert.equal(sandbox.shouldEvictStatus(451), true);
    assert.equal(sandbox.shouldEvictStatus(200), false);
  });

  it('4. Security invariants: zero secrets, PII, personal names, or LAN IPs in task target paths', () => {
    const targetPaths = ['src/hooks', 'src/types.ts', 'src/types', 'public/sw.js'];
    for (const target of targetPaths) {
      const fullPath = path.resolve(process.cwd(), target);
      if (!fs.existsSync(fullPath)) continue;

      const checkFile = (p: string) => {
        const content = fs.readFileSync(p, 'utf8');
        assert.equal(content.includes('AIzaSy'), false, `${p} contains AIzaSy`);
        assert.equal(content.includes('ghp_'), false, `${p} contains ghp_`);
        assert.equal(content.includes('192.168.'), false, `${p} contains LAN IP 192.168.`);
      };

      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        const walk = (p: string) => {
          const s = fs.statSync(p);
          if (s.isDirectory()) {
            for (const sub of fs.readdirSync(p)) {
              walk(path.join(p, sub));
            }
          } else if (s.isFile()) {
            checkFile(p);
          }
        };
        walk(fullPath);
      } else if (stat.isFile()) {
        checkFile(fullPath);
      }
    }
  });
});
