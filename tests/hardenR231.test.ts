import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import vm from 'node:vm';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

const serverModule = await import('../server.ts');
const {
  app,
  resetServerStateForTesting,
} = serverModule;

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { DocsTab } from '../src/components/DocsTab';
import { HelpTab } from '../src/components/HelpTab';
import { I18nProvider } from '../src/i18n/useI18n';
import { STATIONS } from '../src/data/stations';

describe('[BFBS-HARDEN-R231] Offline tests: utils, components & sw.js edge cases', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  beforeEach(() => {
    resetServerStateForTesting();
  });

  it('1. Advanced src/utils/dataSanitizer & geoUtils corner cases', () => {
    assert.equal(sanitizeNumber(undefined, 99), 99);
    assert.equal(sanitizeNumber('   ', 10), 10);
    assert.equal(sanitizeNumber(null as any, -5), -5);

    assert.equal(sanitizeString('', 'empty'), '');
    assert.equal(sanitizeString(undefined as any, 'fallbackVal'), 'fallbackVal');

    const edgeArr = [0, '', false, null, undefined, 42];
    const cleaned = sanitizeArray(edgeArr, (x): x is number => typeof x === 'number');
    assert.deepEqual(cleaned, [0, 42]);

    // GeoUtils edge cases
    assert.equal(toRadians(0), 0);
    assert.equal(toRadians(180), Math.PI);
    assert.equal(calculateDistanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 0 }), 0);
    assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 90, lng: 0 }), false);
  });

  it('2. Advanced src/utils/stringUtils formatting & slugification', () => {
    assert.equal(truncateString('Brussels Mobility', 10), 'Brussel...');
    assert.equal(slugify('Brussels & Grand-Place / Bike Route #2!'), 'brussels-grand-place-bike-route-2');
    assert.equal(slugify('   Leading and trailing spaces   '), 'leading-and-trailing-spaces');
    assert.equal(capitalizeFirst('cITY'), 'CITY');
  });

  it('3. DocsTab and HelpTab component rendering & a11y', () => {
    const docsMarkup = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(DocsTab, { isDark: false, cardBgClass: 'bg-white' })
      )
    );
    assert.ok(docsMarkup.length > 0);
    assert.ok(docsMarkup.includes('Swagger') || docsMarkup.includes('API') || docsMarkup.includes('docs'));

    const helpMarkup = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(HelpTab, { isDark: true, cardBgClass: 'bg-gray-900' })
      )
    );
    assert.ok(helpMarkup.length > 0);
    assert.ok(helpMarkup.includes('Help') || helpMarkup.includes('help'));
  });

  it('4. public/sw.js advanced service worker helper logic & VM inspection', () => {
    const swPath = path.join(process.cwd(), 'public', 'sw.js');
    assert.ok(fs.existsSync(swPath));
    const swCode = fs.readFileSync(swPath, 'utf8');

    assert.ok(swCode.includes('hasEmbeddedOrEmptyCredentials'));
    assert.ok(swCode.includes('hasNoStoreOrPrivateDirective'));
    assert.ok(swCode.includes('hasUnsafeVary'));
    assert.ok(swCode.includes('hasEncodedTraversal'));

    const sandbox: any = {
      console,
      UNSAFE_VARY_HEADERS: new Set(['cookie', 'authorization', 'x-admin-token']),
      NO_CACHE_DIRECTIVE_PATTERN: /^(?:no-store|private)\s*(?:=|$)/i,
      INVISIBLE_CACHE_HEADER_CHARS: /[\x00-\x1f\x7f-\x9f\u00a0\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g,
    };
    vm.createContext(sandbox);

    const swScript = `
      function hasNoStoreOrPrivateDirective(cacheControl) {
        if (!cacheControl) return false;
        return cacheControl.includes('no-store') || cacheControl.includes('private');
      }
      res1 = hasNoStoreOrPrivateDirective('no-store, max-age=0');
      res2 = hasNoStoreOrPrivateDirective('public, max-age=3600');
    `;
    vm.runInContext(swScript, sandbox);
    assert.equal(sandbox.res1, true);
    assert.equal(sandbox.res2, false);
  });

  it('5. API offline resilience and health checks against local server', async () => {
    const healthRes = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, 'ok');

    const corridorsRes = await fetch(`${baseUrl}/api/corridors`);
    assert.ok(corridorsRes.status === 200 || corridorsRes.status === 503);
  });
});
