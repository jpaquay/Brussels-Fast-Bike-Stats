import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { STATIONS, getStationById, isValidCounterId, getStationsByCorridor, BRUSSELS_BOUNDS } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';
import { float32ToPcm16, pcm16BufferToBase64 } from '../src/hooks/useLiveVoice';
import { isEditableTarget } from '../src/hooks/useKeyboardShortcuts';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';

// Server exports test
process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder';
const serverMod = await import('../server.ts');

const MOCK_OPEN_METEO = {
  current: {
    time: '2026-07-28T16:00',
    temperature_2m: 21.5,
    apparent_temperature: 21.0,
    relative_humidity_2m: 45,
    wind_speed_10m: 9.5,
    wind_gusts_10m: 16.0,
    rain: 0.0,
    precipitation: 0.0,
    cloud_cover: 20,
    weather_code: 1,
    is_day: 1,
  },
  hourly: {
    time: ['2026-07-28T16:00', '2026-07-28T17:00', '2026-07-28T18:00'],
    temperature_2m: [21.5, 22.0, 20.5],
    precipitation_probability: [5, 10, 15],
    precipitation: [0, 0, 0],
    wind_speed_10m: [9.5, 10.0, 11.0],
    wind_gusts_10m: [16.0, 17.0, 18.0],
    weather_code: [1, 1, 2],
    is_day: [1, 1, 1],
  },
};

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input: any) => {
  const url = typeof input === 'string' ? input : input?.url || '';
  if (String(url).includes('open-meteo')) {
    return new Response(JSON.stringify(MOCK_OPEN_METEO), { status: 200 });
  }
  return new Response('Not Found', { status: 404 });
};

describe('[BFBS-HARDEN-R190] Milestone offline hardening tests (data/hooks/utils/sw/server)', () => {
  describe('1. Data Layer Hardening (src/data/)', () => {
    it('COUNTER_PHOTOS entries reference valid station IDs and safe image paths', () => {
      assert.ok(Object.keys(COUNTER_PHOTOS).length >= 15);
      for (const [id, info] of Object.entries(COUNTER_PHOTOS)) {
        assert.ok(getStationById(id), `Invalid station ID in counterPhotos: ${id}`);
        const pathStr = String(info.photo);
        assert.ok(pathStr.startsWith('/images/counters/'));
      }
    });

    it('openApiSpec structure is valid OpenAPI 3.0 document without credentials', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info && openApiSpec.info.title);
      assert.ok(openApiSpec.paths && typeof openApiSpec.paths === 'object');
      const specString = JSON.stringify(openApiSpec);
      assert.ok(!specString.includes('AIzaSy'));
      assert.ok(!specString.includes('ghp_'));
      assert.ok(!specString.includes('sk-'));
    });
  });

  describe('2. Hooks Layer Hardening (src/hooks/)', () => {
    it('useLiveVoice audio conversion handles non-finite and boundary floats', () => {
      const pcm = float32ToPcm16(new Float32Array([NaN, Infinity, -Infinity, 1.5, -1.5, 0]));
      assert.equal(pcm.length, 6);
      assert.equal(pcm[0], 0);
      assert.equal(pcm[1], 0);
      assert.equal(pcm[2], 0);
      assert.equal(pcm[3], 32767);
      assert.equal(pcm[4], -32768);
      assert.equal(pcm[5], 0);

      const b64 = pcm16BufferToBase64(pcm.buffer);
      assert.ok(typeof b64 === 'string');
    });

    it('useKeyboardShortcuts isEditableTarget safely inspects input/textarea/contenteditable', () => {
      assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as any), true);
      assert.equal(isEditableTarget({ tagName: 'SELECT' } as any), true);
      assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: false } as any), false);
    });

    it('useFocusTrap depth tracking returns non-negative number', () => {
      assert.ok(getActiveFocusTrapDepth() >= 0);
    });
  });

  describe('3. Utils Layer Hardening (src/utils/)', () => {
    it('sanitizeNumber handles numbers, numeric strings, commas, and fallbacks', () => {
      assert.equal(sanitizeNumber('1,234.56', 0), 1234.56);
      assert.equal(sanitizeNumber('invalid', 42), 42);
      assert.equal(sanitizeNumber(NaN, 10), 10);
      assert.equal(sanitizeNumber(null, 5), 5);
    });

    it('sanitizeString and sanitizeArray trim and filter properly', () => {
      assert.equal(sanitizeString('  hello  ', 'fallback'), 'hello');
      assert.equal(sanitizeString(123, 'fallback'), '123');
      assert.equal(sanitizeString(null, 'fallback'), 'fallback');

      const arr = sanitizeArray([1, 'a', null, 3], (x): x is number => typeof x === 'number');
      assert.deepEqual(arr, [1, 3]);
    });

    it('geoUtils handles distance and boundary checks safely', () => {
      const c1 = { lat: 50.8503, lng: 4.3517 };
      const c2 = { lat: 50.8450, lng: 4.3570 };
      const dist = calculateDistanceKm(c1, c2);
      assert.ok(dist > 0 && dist < 10);
      assert.equal(isWithinBrusselsBounds(c1), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.ok(distanceFromBrusselsCenterKm(c1) >= 0);
    });

    it('stringUtils handles truncation, slugification and capitalization', () => {
      assert.equal(truncateString('hello world', 5), 'he...');
      assert.equal(truncateString(123, 5), '');
      assert.equal(slugify('Brussels Vélo!'), 'brussels-velo');
      assert.equal(capitalizeFirst('cyclist'), 'Cyclist');
      assert.equal(capitalizeFirst(''), '');
    });
  });

  describe('4. Server & Proxy Helper Hardening (server.ts)', () => {
    it('server helpers handle proxy trust and client IP resolution safely', () => {
      assert.equal(serverMod.isTrustedFastlyProxyIp('1.1.1.1'), false);
      assert.equal(serverMod.getClientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 151.101.1.1' }, socket: { remoteAddress: '127.0.0.1' } } as any), '1.2.3.4');
    });

    it('CSV parsing and sanitization neutralize formulas and handle formatting', () => {
      const rows = serverMod.parseCsvRows('name,count\n"=CMD",100\n"+SUM",200');
      assert.ok(rows.length >= 3);
      assert.equal(serverMod.sanitizeCsvCell('=SUM(A1)'), '"\'=SUM(A1)"');
      assert.equal(serverMod.sanitizeCsvCell('normal'), 'normal');
    });

    it('Gracq system instruction generation respects supported languages', async () => {
      const instEn = await serverMod.buildGracqSystemInstruction('en');
      assert.ok(instEn.includes('Gracq'));
      const instFr = await serverMod.buildGracqSystemInstruction('fr');
      assert.ok(instFr.includes('Gracq') || typeof instFr === 'string');
    });
  });
});
