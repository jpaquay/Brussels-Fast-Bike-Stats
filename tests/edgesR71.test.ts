import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  isSafeMarkdownHref,
  isSafeMarkdownImageSrc,
  isSafeGeneratedImageUrl,
  formatSafeMapUrlsSection,
} from '../src/components/GracqChatDrawer';
import {
  parseCompareQueryParam,
  buildCompareShareUrl,
} from '../src/components/StationDuelModal';
import {
  ShareSnapshotModal,
  getSafeShareUrl,
} from '../src/components/ShareSnapshotModal';
import { I18nProvider } from '../src/i18n/useI18n';
import { computeCorridorIntelligence } from '../src/services/corridorIntelligence';

(globalThis as Record<string, unknown>).__R71_REACT__ = React;

const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:r71-react-leaflet';
const STUB_LEAFLET = 'virtual:r71-leaflet';
const STUB_CSS = 'virtual:r71-css';

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: STUB_REACT_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet') return { url: STUB_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet/dist/leaflet.css') return { url: STUB_CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === STUB_CSS) {
    return { format: 'module', source: 'export default {};', shortCircuit: true };
  }
  if (url === STUB_LEAFLET) {
    return {
      format: 'module',
      source: 'export default { divIcon: (opts) => opts };',
      shortCircuit: true,
    };
  }
  if (url === STUB_REACT_LEAFLET) {
    return {
      format: 'module',
      source: \`
        const R = globalThis.__R71_REACT__;
        const wrap = (tag) => ({ children }) => R.createElement(tag, null, children);
        export const MapContainer = wrap('div');
        export const TileLayer = () => null;
        export const Marker = wrap('div');
        export const Popup = wrap('div');
        export const CircleMarker = () => null;
      \`,
      shortCircuit: true,
    };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript;base64,${Buffer.from(STUB_LOADER).toString('base64')}`);

const {
  createBikeCounterIcon,
  toSafeMarkerColor,
} = await import('../src/components/MapTab');

describe('[BFBS-HARDEN-R71] App.tsx & Gracq/Map/Share/Duel Deep Audit Hardening', () => {
  describe('1. GracqChatDrawer XSS, Control-Char & Double-Submit Race Hardening', () => {
    it('rejects C1 control characters and multi-encoded control/traversal sequences', () => {
      assert.equal(isSafeMarkdownHref('https://example.com/\u0085path'), false);
      assert.equal(isSafeMarkdownHref('https://example.com/\u009f'), false);
      assert.equal(isSafeMarkdownImageSrc('/images/test\u0080.png'), false);
      assert.equal(isSafeMarkdownImageSrc('/images/test%25252500.png'), false);
      assert.equal(isSafeMarkdownImageSrc('/images/test%2525257f.png'), false);
      assert.equal(isSafeMarkdownImageSrc('/images/test%2525252e%2525252e/x.png'), false);
      assert.equal(isSafeMarkdownImageSrc('/images/safe-photo.webp'), true);
      assert.equal(isSafeGeneratedImageUrl('/images/test\u0085.png'), false);
    });

    it('sanitizes markdown heading control chars and asterisk breakouts in formatSafeMapUrlsSection', () => {
      const section = formatSafeMapUrlsSection(
        ['https://example.com/route-1', 'javascript:alert(1)'],
        'Map**\n\u0085Links*',
      );
      assert.equal(section.includes('\u0085'), false);
      assert.equal(section.includes('\nLinks'), false);
      assert.match(section, /\*\*Map Links\*\*/);
      assert.equal(section.includes('javascript:'), false);
    });

    it('guards handleSendMessage against synchronous same-tick double-submit races', () => {
      const src = fs.readFileSync(path.resolve('src/components/GracqChatDrawer.tsx'), 'utf8');
      assert.match(src, /isSubmittingRef\s*=\s*useRef\(false\)/);
      assert.match(src, /if \(!text \|\| isLoading \|\| isSubmittingRef\.current\) return;/);
      assert.match(src, /isSubmittingRef\.current\s*=\s*true;/);
    });
  });

  describe('2. MapTab CSS Injection, Payload Validation & Hash Compare Hardening', () => {
    it('toSafeMarkerColor allows valid CSS colors and blocks style-declaration injection', () => {
      assert.equal(toSafeMarkerColor('#10b981'), '#10b981');
      assert.equal(toSafeMarkerColor('#abc'), '#abc');
      assert.equal(toSafeMarkerColor('rgb(16, 185, 129)'), 'rgb(16, 185, 129)');
      assert.equal(toSafeMarkerColor('rgba(16, 185, 129, 0.5)'), 'rgba(16, 185, 129, 0.5)');
      assert.equal(toSafeMarkerColor('emerald'), 'emerald');
      assert.equal(
        toSafeMarkerColor('red; background-image: url(https://example.com/pixel)'),
        '#10b981',
      );
      assert.equal(toSafeMarkerColor('expression(alert(1))'), '#10b981');
      assert.equal(toSafeMarkerColor(''), '#10b981');
      assert.equal(toSafeMarkerColor(null), '#10b981');
    });

    it('createBikeCounterIcon sanitizes adversarial haloColor in inline style attribute', () => {
      const icon = createBikeCounterIcon(
        {
          id: 'CB1101',
          shortLabel: 'Sample Station',
          street: 'Sample Street 1',
          commune: 'Brussels',
          district: 'Center',
          postalCode: '1000',
          corridor: 'pentagon',
          coordinates: { lat: 50.85, lng: 4.35 },
          photo: '/images/counters/CB1101.webp',
          caption: 'Sample',
          avgSpeedKmh: 18,
          speedAvgLabel: '18 km/h',
          peakHourBikes: 400,
          peakHourTime: '08:00',
          peakHourLabel: '400/h',
          peakDayBikes: 4000,
          peakDayLabel: '4,000/day',
        },
        '42',
        {
          ratio: 0.5,
          iconSize: 40,
          haloRadius: 24,
          haloColor: 'red;background-image:url(https://example.com/tracker)',
          haloOpacity: 0.4,
          badgeColorClass: 'bg-rose-600 text-white',
          hasSurgeHalo: true,
        },
      ) as unknown as { html?: string };
      const html = icon.html ?? '';
      assert.equal(html.includes('background-image'), false);
      assert.equal(html.includes('background-color: #10b981;'), true);
    });

    it('checks own data key before accepting /api/bike-data payload and parses hash compare query', () => {
      const src = fs.readFileSync(path.resolve('src/components/MapTab.tsx'), 'utf8');
      assert.match(src, /Object\.prototype\.hasOwnProperty\.call\(obj, 'data'\)/);
      assert.match(src, /parseCompareQueryParam\(\s*`\$\{window\.location\.search \|\| ''\}\$\{window\.location\.hash \|\| ''\}`/);
    });
  });

  describe('3. ShareSnapshotModal Safe URL, Dialog Landmark & Blob Timer Cleanup', () => {
    it('getSafeShareUrl allows http/https and rejects javascript/data/malformed URLs', () => {
      assert.equal(getSafeShareUrl('https://example.com/stats?lang=fr'), 'https://example.com/stats?lang=fr');
      assert.equal(getSafeShareUrl('http://example.local/map'), 'http://example.local/map');
      assert.equal(getSafeShareUrl('javascript:alert(1)'), 'https://fb.netdev.be');
      assert.equal(getSafeShareUrl('data:text/html,<script>alert(1)</script>'), 'https://fb.netdev.be');
      assert.equal(getSafeShareUrl('not-a-valid-url'), 'https://fb.netdev.be');
    });

    it('renders dialog landmarks and cleans up blob revoke timers on unmount or failed click', () => {
      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(ShareSnapshotModal, {
            isOpen: true,
            onClose: () => {},
            isDark: false,
            ytdTotal: 1000,
            todayTotal: 50,
            hourTotal: 10,
            weather: null,
            corridorReport: computeCorridorIntelligence(null),
          }),
        ),
      );
      assert.match(html, /role="dialog"[^>]*aria-modal="true"/i);
      assert.match(html, /aria-labelledby="share-snapshot-title"/i);
      assert.match(html, /aria-describedby="share-snapshot-subtitle"/i);

      const src = fs.readFileSync(path.resolve('src/components/ShareSnapshotModal.tsx'), 'utf8');
      assert.match(src, /pendingRevokesRef/);
      assert.match(src, /clearTimeout\(entry\.timer\)/);
      assert.match(src, /if \(didClick\) \{/);
      assert.match(src, /safeRevokeObjectUrl\(url\);/);
    });
  });

  describe('4. StationDuelModal Query Masking, Scheme Guard, Payload & Swap Invariants', () => {
    it('parseCompareQueryParam does not let xcompare= mask a real compare= parameter in the hash', () => {
      assert.deepEqual(
        parseCompareQueryParam('?xcompare=CB1142,CB1101#map?compare=CB1101,CJM90'),
        ['CB1101', 'CJM90'],
      );
      assert.deepEqual(
        parseCompareQueryParam('?foo=bar&compare=CB1142,CB1101#map?compare=CB1101,CJM90'),
        ['CB1142', 'CB1101'],
      );
    });

    it('buildCompareShareUrl rejects non-HTTP(S) schemes like javascript: and data:', () => {
      assert.equal(
        buildCompareShareUrl('CB1142', 'CB1101', 'javascript:alert(1)'),
        '?compare=CB1142%2CCB1101',
      );
      assert.equal(
        buildCompareShareUrl('CB1142', 'CB1101', 'data:text/html,hello'),
        '?compare=CB1142%2CCB1101',
      );
      assert.equal(
        buildCompareShareUrl('CB1142', 'CB1101', 'https://example.com/map?lang=en'),
        'https://example.com/map?lang=en&compare=CB1142%2CCB1101',
      );
    });

    it('validates own data key on /api/bike-data response and swaps on self-selection', () => {
      const src = fs.readFileSync(path.resolve('src/components/StationDuelModal.tsx'), 'utf8');
      assert.match(src, /Object\.prototype\.hasOwnProperty\.call\(obj, 'data'\) \? obj\.data : obj/);
      assert.match(src, /const nextB = nextId === stationB\.id \? stationA\.id : stationB\.id;/);
      assert.match(src, /const nextA = nextId === stationA\.id \? stationB\.id : stationA\.id;/);
    });
  });

  describe('5. App.tsx Stale Source Recovery & Prototype-Pollution Guards', () => {
    it('resets bikeDataSource to live when X-Data-Source header is absent on valid 200 payload', () => {
      const src = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
      assert.match(src, /setBikeDataSource\(srcHeader \|\| 'live'\);/);
      assert.match(src, /function getOwnBikeEntry\(/);
      assert.match(src, /Object\.prototype\.hasOwnProperty\.call\(bikeData, id\)/);
      assert.doesNotMatch(src, /from '\.\.?\/server/);
    });
  });
});
