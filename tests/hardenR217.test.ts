import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer.ts';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils.ts';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils.ts';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap.ts';
import { STATIONS } from '../src/data/stations.ts';

describe('[BFBS-HARDEN-R217] Offline tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/ dataSanitizer.ts edge cases and robustness', () => {
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber('123.45'), 123.45);
    assert.equal(sanitizeNumber('1,234.56'), 1234.56);
    assert.equal(sanitizeNumber(NaN, 10), 10);
    assert.equal(sanitizeNumber(Infinity, 20), 20);
    assert.equal(sanitizeNumber(null, 5), 5);
    assert.equal(sanitizeNumber({}, 0), 0);

    assert.equal(sanitizeString('  Brussels Cycling  '), 'Brussels Cycling');
    assert.equal(sanitizeString(100), '100');
    assert.equal(sanitizeString(null, 'fallback'), 'fallback');
    assert.equal(sanitizeString(undefined, 'default'), 'default');
    assert.equal(sanitizeString({}), '');

    const validator = (x: unknown): x is number => typeof x === 'number' && x > 0;
    assert.deepEqual(sanitizeArray([1, -2, '3', 5], validator), [1, 5]);
    assert.deepEqual(sanitizeArray('not-an-array', validator), []);
    assert.deepEqual(sanitizeArray(null), []);
  });

  it('2. src/utils/ geoUtils.ts edge cases and coordinate validation', () => {
    const centerCoord = { lat: 50.8467, lng: 4.3525 };
    const otherCoord = { lat: 50.8798, lng: 4.4011 };

    const dist = calculateDistanceKm(centerCoord, otherCoord);
    assert.ok(dist > 0);
    assert.ok(dist < 10);

    assert.equal(calculateDistanceKm(null as any, otherCoord), 0);
    assert.equal(calculateDistanceKm(centerCoord, { lat: NaN, lng: 4.35 } as any), 0);

    assert.equal(isWithinBrusselsBounds(centerCoord), true);
    assert.equal(isWithinBrusselsBounds({ lat: 51.5, lng: 4.35 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);
    assert.equal(isWithinBrusselsBounds({ lat: NaN, lng: NaN } as any), false);

    const centerDist = distanceFromBrusselsCenterKm(centerCoord);
    assert.equal(centerDist, 0);
  });

  it('3. src/utils/ stringUtils.ts normalization and slugification', () => {
    assert.equal(truncateString('Brussels Fast Bike Stats', 10), 'Brussel...');
    assert.equal(truncateString('Short', 20), 'Short');
    assert.equal(truncateString(12345 as any), '');

    assert.equal(slugify('Brussels Vélo & Mobilité!'), 'brussels-velo-mobilite');
    assert.equal(slugify('   Aéro-Bridge 2026?   '), 'aero-bridge-2026');
    assert.equal(slugify(null as any), '');

    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst('B'), 'B');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(123 as any), '');
  });

  it('4. Components & hooks focus trap state consistency', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.ok(STATIONS.length >= 18);
  });

  it('5. public/sw.js service worker offline cache fallback & edge cases', async () => {
    const swPath = path.resolve(process.cwd(), 'public', 'sw.js');
    const code = fs.readFileSync(swPath, 'utf8');
    const listeners = new Map<string, (event: any) => void>();
    const cacheStores = new Map<string, Map<string, Response>>();

    const makeCache = (store: Map<string, Response>) => ({
      async match(req: any) {
        const key = typeof req === 'string' ? req : req.url;
        const hit = store.get(key);
        return hit ? hit.clone() : undefined;
      },
      async put(req: any, res: Response) {
        const key = typeof req === 'string' ? req : req.url;
        store.set(key, res.clone());
      },
      async delete(req: any) {
        const key = typeof req === 'string' ? req : req.url;
        return store.delete(key);
      },
      async keys() {
        return Array.from(store.keys()).map((url) => ({ url }));
      },
      async addAll() {},
    });

    const cachesMock = {
      async open(name: string) {
        if (!cacheStores.has(name)) cacheStores.set(name, new Map());
        return makeCache(cacheStores.get(name)!);
      },
      async keys() {
        return Array.from(cacheStores.keys());
      },
      async delete(name: string) {
        return cacheStores.delete(name);
      },
    };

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
      caches: cachesMock,
      fetch: async () => {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      self: {
        location: { origin: 'https://fb.netdev.be' },
        addEventListener: (type: string, fn: (event: any) => void) => {
          listeners.set(type, fn);
        },
        skipWaiting: async () => {},
        clients: { claim: async () => {} },
      },
    };

    vm.runInNewContext(code, sandbox, { filename: 'sw.js' });

    assert.ok(listeners.has('fetch'));
    const fetchListener = listeners.get('fetch')!;
    let responded: Promise<Response> | null = null;
    const waitUntilPromises: Promise<unknown>[] = [];

    fetchListener({
      request: new Request('https://fb.netdev.be/api/corridors'),
      respondWith(p: Promise<Response>) {
        responded = p;
      },
      waitUntil(p: Promise<unknown>) {
        waitUntilPromises.push(p);
      },
    });

    assert.ok(responded);
    const res = await responded;
    await Promise.all(waitUntilPromises);
    assert.ok(res);
    assert.equal(res.status, 200);
  });
});
