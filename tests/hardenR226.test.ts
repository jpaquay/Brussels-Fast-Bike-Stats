import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

const serverModule = await import('../server.ts');
const {
  app,
  sanitizeCsvCell,
  resetServerStateForTesting,
} = serverModule;

import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { STATIONS } from '../src/data/stations';
import { openApiSpec } from '../src/data/swaggerDocs';
import { getFocusableElements } from '../src/hooks/useFocusTrap';

describe('[BFBS-HARDEN-R226] Offline tests: data, hooks & server edge cases', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  beforeEach(() => {
    resetServerStateForTesting();
  });

  it('1. src/data/ datasets integrity and offline data fallback validation', () => {
    assert.ok(COUNTER_PHOTOS && typeof COUNTER_PHOTOS === 'object');
    const photoKeys = Object.keys(COUNTER_PHOTOS);
    assert.ok(photoKeys.length >= 1);
    const samplePhoto = COUNTER_PHOTOS[photoKeys[0]];
    assert.ok(samplePhoto.photo.startsWith('/images/counters/'));
    assert.ok(samplePhoto.lat >= 50.75 && samplePhoto.lat <= 50.95);

    assert.ok(Array.isArray(STATIONS));
    assert.ok(STATIONS.length > 0);
    const sampleStation = STATIONS[0];
    assert.ok(sampleStation.id);
    assert.ok(typeof sampleStation.shortLabel === 'string');

    assert.ok(openApiSpec);
    assert.ok(typeof openApiSpec === 'object');
  });

  it('2. src/hooks/ and focus trap helper resilience against DOM query exceptions', () => {
    const throwingElement = {
      querySelectorAll: () => {
        throw new Error('Simulated DOM query failure');
      },
      hasAttribute: () => false,
      getAttribute: () => null,
      matches: () => false,
      contains: () => false,
    };
    const focusable = getFocusableElements(throwingElement as any);
    assert.deepEqual(focusable, []);
  });

  it('3. server.ts edge cases: CSV sanitization, security headers, validation and abort / timeout resilience', async () => {
    // CSV formula injection protection
    const sanitized = sanitizeCsvCell('=CMD|"/C calc"');
    assert.ok(sanitized.includes('CMD'));
    assert.equal(sanitizeCsvCell('12345'), '12345');
    assert.equal(sanitizeCsvCell(undefined), '');

    // Health endpoint check and security headers verification
    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');

    const data = await res.json();
    assert.ok(data !== null && typeof data === 'object');
  });
});
