import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  sanitizeNumber,
  sanitizeString,
  sanitizeArray,
} from '../src/utils/dataSanitizer';

import {
  toRadians,
  calculateDistanceKm,
  isWithinBrusselsBounds,
  distanceFromBrusselsCenterKm,
} from '../src/utils/geoUtils';

import {
  truncateString,
  slugify,
  capitalizeFirst,
} from '../src/utils/stringUtils';

import {
  getActiveFocusTrapDepth,
  getFocusableElements,
} from '../src/hooks/useFocusTrap';

import {
  ErrorBoundaryFallback,
} from '../src/components/ErrorBoundary';

import {
  isSafeMarkdownHref,
  isSafeMarkdownImageSrc,
  isSafeGeneratedImageUrl,
  buildChatPayloadMessages,
  formatSafeMapUrlsSection,
} from '../src/components/GracqChatDrawer';

const PUBLIC_DIR = path.join(process.cwd(), 'public');
const SW_PATH = path.join(PUBLIC_DIR, 'sw.js');

describe('[BFBS-HARDEN-R184] Offline tests: utils, components & sw.js edge cases', () => {
  describe('1. Utils Edge Cases (src/utils/)', () => {
    it('dataSanitizer handles numbers, strings, arrays and fallbacks robustly', () => {
      assert.equal(sanitizeNumber(42), 42);
      assert.equal(sanitizeNumber('1,234.56'), 1234.56);
      assert.equal(sanitizeNumber(NaN, 10), 10);
      assert.equal(sanitizeNumber(null, 5), 5);

      assert.equal(sanitizeString('  hello  '), 'hello');
      assert.equal(sanitizeString(100), '100');
      assert.equal(sanitizeString(null, 'fallback'), 'fallback');

      assert.equal(sanitizeArray(null).length, 0);
      assert.deepEqual(sanitizeArray([1, 2, 3], (x): x is number => typeof x === 'number' && x > 1), [2, 3]);
    });

    it('geoUtils handles angles, distances, and Brussels bounds correctly', () => {
      assert.equal(toRadians(180), Math.PI);
      assert.equal(toRadians(NaN), 0);

      const dist = calculateDistanceKm({ lat: 50.84, lng: 4.35 }, { lat: 50.85, lng: 4.36 });
      assert.ok(dist > 0);
      assert.equal(calculateDistanceKm(null as any, null as any), 0);

      assert.equal(isWithinBrusselsBounds({ lat: 50.84, lng: 4.35 }), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);

      const centerDist = distanceFromBrusselsCenterKm({ lat: 50.84, lng: 4.35 });
      assert.ok(typeof centerDist === 'number');
    });

    it('stringUtils handles truncation, slugification and capitalization safely', () => {
      assert.equal(truncateString('Brussels Mobility', 10), 'Brussel...');
      assert.equal(truncateString(123 as any), '');
      assert.equal(slugify('Bruxelles-Capitale / Brussels-Capital'), 'bruxelles-capitale-brussels-capital');
      assert.equal(slugify(null), '');
      assert.equal(capitalizeFirst('mobility'), 'Mobility');
      assert.equal(capitalizeFirst(''), '');
    });
  });

  describe('2. Components & Hooks Edge Cases (src/components/, src/hooks/)', () => {
    it('useFocusTrap and ErrorBoundaryFallback handle edges cleanly', () => {
      assert.equal(getActiveFocusTrapDepth(), 0);
      assert.deepEqual(getFocusableElements(null), []);

      const html = renderToStaticMarkup(
        React.createElement(ErrorBoundaryFallback, {
          title: 'Error',
          description: 'Something failed',
          retryLabel: 'Retry',
          reloadLabel: 'Reload',
          onRetry: () => {},
        })
      );
      assert.ok(html.includes('Error'));
      assert.ok(html.includes('Retry'));
    });

    it('GracqChatDrawer helpers validate URLs, markdown sources, and chat payloads', () => {
      assert.equal(isSafeMarkdownHref('https://fb.netdev.be'), true);
      assert.equal(isSafeMarkdownHref('javascript:alert(1)'), false);
      assert.equal(isSafeMarkdownHref('https://user:pass@fb.netdev.be'), false);

      assert.equal(isSafeMarkdownImageSrc('/images/counters/CB1101.webp'), true);
      assert.equal(isSafeMarkdownImageSrc('https://external.com/img.png'), false);

      assert.equal(isSafeGeneratedImageUrl('data:image/png;base64,iVBORw0KGgo='), true);
      assert.equal(isSafeGeneratedImageUrl('invalid'), false);

      const payload = buildChatPayloadMessages(
        [
          { role: 'user', text: 'Hello' },
          { role: 'model', text: 'Hi there' },
        ],
        'How are the counters?'
      );
      assert.equal(payload.length, 3);
      assert.equal(payload[2].text, 'How are the counters?');

      const mapSection = formatSafeMapUrlsSection(['https://fb.netdev.be/map'], 'Map URLs');
      assert.ok(mapSection.includes('Map URLs'));
      assert.ok(mapSection.includes('https://fb.netdev.be/map'));
    });
  });

  describe('3. Service Worker Edge Cases (public/sw.js)', () => {
    it('sw.js loads and evaluates in VM sandbox correctly', () => {
      const swCode = fs.readFileSync(SW_PATH, 'utf8');
      const listeners = new Map<string, Array<(e: any) => void>>();
      const sandbox = {
        self: {
          addEventListener(type: string, fn: any) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type)!.push(fn);
          },
          skipWaiting: () => Promise.resolve(),
        },
        caches: {
          open: async () => ({
            addAll: async () => {},
            keys: async () => [],
            match: async () => undefined,
            put: async () => {},
            delete: async () => true,
          }),
          keys: async () => [],
          delete: async () => true,
        },
        clients: {
          claim: () => Promise.resolve(),
        },
        fetch: async () => new Response('ok'),
        Request,
        Response,
        URL,
      };

      assert.doesNotThrow(() => {
        vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });
      });
      assert.ok(listeners.has('install'));
      assert.ok(listeners.has('fetch'));
    });
  });
});
