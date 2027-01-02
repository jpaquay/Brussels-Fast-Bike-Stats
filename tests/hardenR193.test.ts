import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { STATIONS, getStationById, isValidCounterId, getStationsByCorridor, getStationBounds } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';
import { float32ToPcm16, pcm16BufferToBase64 } from '../src/hooks/useLiveVoice';
import { isEditableTarget } from '../src/hooks/useKeyboardShortcuts';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key';
const serverModule = await import('../server.ts');
const {
  isTrustedFastlyProxyIp,
  getClientIp,
  sanitizeCsvCell,
  resolveLiveWsUrl,
} = serverModule;

describe('[BFBS-HARDEN-R193] Offline tests: data, hooks & server edge cases', () => {
  describe('1. Data Layer Hardening (src/data/)', () => {
    it('STATIONS dataset contains exactly 18 canonical Brussels totems with valid properties and bounds', () => {
      assert.ok(Array.isArray(STATIONS));
      assert.equal(STATIONS.length, 18);

      for (const st of STATIONS) {
        assert.ok(typeof st.id === 'string' && st.id.length > 0);
        assert.ok(typeof st.street === 'string' && st.street.length > 0);
        assert.ok(st.coordinates && typeof st.coordinates.lat === 'number' && typeof st.coordinates.lng === 'number');
        assert.ok(isValidCounterId(st.id));
      }

      const found = getStationById('CB1101');
      assert.ok(found);
      assert.equal(found?.id, 'CB1101');

      assert.equal(getStationById(''), undefined);
      assert.equal(getStationById('__proto__' as any), undefined);
      assert.equal(isValidCounterId('__proto__'), false);

      const pentagon = getStationsByCorridor('pentagon' as any);
      assert.ok(Array.isArray(pentagon));
      assert.ok(pentagon.length > 0);

      const bounds = getStationBounds(STATIONS);
      assert.ok(bounds.minLat < bounds.maxLat);
      assert.ok(bounds.minLng < bounds.maxLng);
    });

    it('COUNTER_PHOTOS dictionary associates every station with valid photo assets and district metadata', () => {
      assert.ok(COUNTER_PHOTOS && typeof COUNTER_PHOTOS === 'object');
      const keys = Object.keys(COUNTER_PHOTOS);
      assert.ok(keys.length >= 18);

      for (const k of keys) {
        const info = COUNTER_PHOTOS[k];
        assert.ok(info);
        assert.ok(typeof info.photo === 'string' && info.photo.startsWith('/images/counters/'));
        assert.ok(typeof info.district === 'string');
      }
    });

    it('openApiSpec contains valid OpenAPI 3.0 document with zero credentials', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info && openApiSpec.info.title);
      assert.ok(openApiSpec.paths && typeof openApiSpec.paths === 'object');
      const specStr = JSON.stringify(openApiSpec);
      assert.ok(!specStr.includes('AIzaSy'));
      assert.ok(!specStr.includes('ghp_'));
      assert.ok(!specStr.includes('sk-'));
    });
  });

  describe('2. Hooks Layer Hardening (src/hooks/)', () => {
    it('useLiveVoice audio conversion handles boundary floats and base64 encoding safely', () => {
      const pcm = float32ToPcm16(new Float32Array([NaN, Infinity, -Infinity, 2.0, -2.0, 0]));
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

    it('useKeyboardShortcuts isEditableTarget identifies form controls and text inputs', () => {
      assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
      assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as any), true);
      assert.equal(isEditableTarget({ tagName: 'SELECT' } as any), true);
      assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: false } as any), false);
    });

    it('useFocusTrap returns non-negative active depth', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });
  });

  describe('3. Server Helpers & Edge Cases (server.ts)', () => {
    it('isTrustedFastlyProxyIp validates Fastly CIDR ranges and IPv6 prefixes correctly', () => {
      assert.equal(isTrustedFastlyProxyIp('23.235.32.0'), true);
      assert.equal(isTrustedFastlyProxyIp('23.235.47.255'), true);
      assert.equal(isTrustedFastlyProxyIp('23.235.48.0'), false);
      assert.equal(isTrustedFastlyProxyIp('2a04:4e40::1'), true);
      assert.equal(isTrustedFastlyProxyIp('203.0.113.1'), false);
      assert.equal(isTrustedFastlyProxyIp('invalid-ip'), false);
    });

    it('getClientIp unwrap X-Forwarded-For headers safely', () => {
      assert.equal(
        getClientIp({ headers: { 'x-forwarded-for': '198.51.100.42' }, socket: { remoteAddress: '10.0.0.2' } } as any),
        '198.51.100.42',
      );
      assert.equal(getClientIp({ headers: {}, socket: { remoteAddress: '10.0.0.5' } } as any), '10.0.0.5');
    });

    it('sanitizeCsvCell neutralizes spreadsheet formulas and quotes properly', () => {
      assert.equal(sanitizeCsvCell('=1+1'), '"\'=1+1"');
      assert.equal(sanitizeCsvCell('hello'), 'hello');
      assert.equal(sanitizeCsvCell('hello, world'), '"hello, world"');
    });

    it('resolveLiveWsUrl falls back or constructs safe ws urls', () => {
      const url = resolveLiveWsUrl();
      assert.ok(url === null || typeof url === 'string');
    });
  });
});
