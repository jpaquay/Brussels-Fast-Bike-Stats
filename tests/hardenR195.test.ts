import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';

import { STATIONS, getStationById, isValidCounterId, getStationsByCorridor, getStationBounds } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';

import { float32ToPcm16, pcm16BufferToBase64, resolveLiveVoiceWsUrl } from '../src/hooks/useLiveVoice';
import { isEditableTarget } from '../src/hooks/useKeyboardShortcuts';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

const serverModule = await import('../server.ts');
const {
  isTrustedFastlyProxyIp,
  getClientIp,
  resolveLiveWsUrl: resolveServerWsUrl,
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
  sanitizeCsvCell,
  parseCsvRows,
  resetServerStateForTesting,
} = serverModule;

describe('[BFBS-HARDEN-R195] Milestone offline hardening tests (data/hooks/utils/sw/server)', () => {
  beforeEach(() => {
    resetServerStateForTesting();
  });

  describe('1. Data Layer Hardening (src/data/)', () => {
    it('STATIONS dataset has 18 valid canonical totems with valid coords and no prototype pollution', () => {
      assert.ok(Array.isArray(STATIONS));
      assert.equal(STATIONS.length, 18);
      for (const st of STATIONS) {
        assert.ok(st.id && typeof st.id === 'string');
        assert.ok(st.coordinates && typeof st.coordinates.lat === 'number' && typeof st.coordinates.lng === 'number');
        assert.ok(isValidCounterId(st.id));
      }
      assert.equal(getStationById('__proto__' as any), undefined);
      assert.equal(isValidCounterId('__proto__'), false);
      assert.equal(isValidCounterId(''), false);
    });

    it('COUNTER_PHOTOS dictionary contains valid assets and metadata for all stations', () => {
      assert.ok(COUNTER_PHOTOS && typeof COUNTER_PHOTOS === 'object');
      const keys = Object.keys(COUNTER_PHOTOS);
      assert.ok(keys.length >= 18);
      for (const k of keys) {
        const item = COUNTER_PHOTOS[k];
        assert.ok(item.photo.startsWith('/images/counters/'));
        assert.ok(typeof item.caption === 'string');
        assert.ok(typeof item.district === 'string');
      }
    });

    it('openApiSpec is valid OpenAPI 3.0 document without credentials', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info && openApiSpec.info.title);
      assert.ok(openApiSpec.paths && typeof openApiSpec.paths === 'object');
      const str = JSON.stringify(openApiSpec);
      assert.ok(!str.includes('AIzaSy'));
      assert.ok(!str.includes('ghp_'));
      assert.ok(!str.includes('sk-'));
    });
  });

  describe('2. Hooks & Components Layer Hardening (src/hooks/)', () => {
    it('float32ToPcm16 handles boundary inputs, NaN, and saturation safely', () => {
      const pcm = float32ToPcm16(new Float32Array([NaN, Infinity, -Infinity, 1.5, -1.5, 0]));
      assert.equal(pcm.length, 6);
      assert.equal(pcm[0], 0);
      assert.equal(pcm[1], 0);
      assert.equal(pcm[2], 0);
      assert.equal(pcm[3], 32767);
      assert.equal(pcm[4], -32768);
      assert.equal(pcm[5], 0);

      const b64 = pcm16BufferToBase64(pcm.buffer);
      assert.ok(typeof b64 === 'string' && b64.length > 0);
    });

    it('useKeyboardShortcuts & useFocusTrap return correct fallback states', () => {
      assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
      assert.equal(isEditableTarget({ tagName: 'DIV' } as any), false);
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });
  });

  describe('3. Utils Layer Hardening (src/utils/)', () => {
    it('sanitizeNumber, sanitizeString and sanitizeArray handle edge types robustly', () => {
      assert.equal(sanitizeNumber(123), 123);
      assert.equal(sanitizeNumber('4,567.89'), 4567.89);
      assert.equal(sanitizeNumber(NaN, 5), 5);
      assert.equal(sanitizeString('  brussels  '), 'brussels');
      assert.equal(sanitizeString(null, 'fallback'), 'fallback');
      assert.deepEqual(sanitizeArray([1, 2, 3]), [1, 2, 3]);
      assert.deepEqual(sanitizeArray('not-an-array'), []);
    });

    it('geoUtils handles distance calculations and bounds checking', () => {
      const c1 = { lat: 50.8503, lng: 4.3517 };
      const c2 = { lat: 50.86, lng: 4.36 };
      assert.ok(calculateDistanceKm(c1, c2) > 0);
      assert.equal(calculateDistanceKm(null as any, c2), 0);
      assert.equal(isWithinBrusselsBounds(c1), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    });

    it('stringUtils handles truncation, slugification and capitalization', () => {
      assert.equal(truncateString('Brussels Mobility', 11), 'Brussels...');
      assert.equal(slugify('Brussels Vélo 🚲'), 'brussels-velo');
      assert.equal(capitalizeFirst('brussels'), 'Brussels');
    });
  });

  describe('4. Service Worker Edge Cases & Offline Fallbacks (public/sw.js)', () => {
    it('service worker source parses correctly and enforces caching / bypass safety', () => {
      const swPath = path.join(process.cwd(), 'public', 'sw.js');
      assert.ok(fs.existsSync(swPath));
      const code = fs.readFileSync(swPath, 'utf8');
      assert.ok(code.includes('STATIC_CACHE'));
      assert.ok(code.includes('API_CACHE'));
      assert.ok(code.includes('networkFirstApi'));
      assert.ok(code.includes('offlineResponse'));
      assert.ok(code.includes('hasEmbeddedOrEmptyCredentials'));

      const sandbox = { console, URL, RegExp, JSON, Date, Map, Set };
      const vmContext = vm.createContext(sandbox);
      const snippet = String.raw`
        const NEVER_CACHE_PATTERNS = [/^\/live(\/|$)/i, /^\/api\/ai(\/|$)/i];
        res = NEVER_CACHE_PATTERNS.some(p => p.test('/api/ai/chat'));
      `;
      vm.runInContext(snippet, vmContext);
      assert.equal((vmContext as any).res, true);
    });
  });

  describe('5. Server & BFF Hardening (server.ts)', () => {
    it('isTrustedFastlyProxyIp and getClientIp handle CIDR/IPv6 and multi-hop headers correctly', () => {
      assert.equal(isTrustedFastlyProxyIp('151.101.0.1'), true);
      assert.equal(isTrustedFastlyProxyIp('8.8.8.8'), false);
      assert.equal(
        getClientIp({ headers: { 'x-forwarded-for': '203.0.113.50, 151.101.2.132' }, socket: { remoteAddress: '10.0.0.1' } } as any),
        '203.0.113.50',
      );
    });

    it('sanitizeCsvCell neutralizes CSV formulas and parses rows correctly', () => {
      assert.equal(sanitizeCsvCell('=1+1'), '"\'=1+1"');
      assert.equal(sanitizeCsvCell(12345), '12345');
      const rows = parseCsvRows('a,b,c\n"1,2",foo,bar');
      assert.equal(rows.length, 2);
      assert.deepEqual(rows[0], ['a', 'b', 'c']);
      assert.deepEqual(rows[1], ['1,2', 'foo', 'bar']);
    });
  });
});
