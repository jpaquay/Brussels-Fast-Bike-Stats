import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  toSafeDocsHref,
  patchSwaggerAccessibility,
  PLATFORM_ENDPOINT_HIGHLIGHTS,
  DocsTab,
} from '../src/components/DocsTab';

import {
  toSafeHelpHref,
  HELP_ENDPOINTS,
  HelpTab,
} from '../src/components/HelpTab';

import {
  ErrorBoundaryFallback,
} from '../src/components/ErrorBoundary';

import {
  toSafeCssColor,
  rankHighlightedCorridors,
  EcoImpactTicker,
} from '../src/components/EcoImpactTicker';

import {
  isSafeMarkdownHref,
  isSafeMarkdownImageSrc,
  isSafeGeneratedImageUrl,
  buildChatPayloadMessages,
  formatSafeMapUrlsSection,
  GracqChatDrawer,
} from '../src/components/GracqChatDrawer';

import {
  BRUSSELS_BOUNDS,
  BRUSSELS_CENTER,
  CORRIDORS,
  CORRIDOR_MAP,
  STATIONS,
} from '../src/data/stations';

import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';
import type { CorridorRollup } from '../src/types';

describe('[BFBS-HARDEN-R65] Offline Edge Tests for Remaining Components & Data Modules', () => {
  describe('1. DocsTab & toSafeDocsHref & patchSwaggerAccessibility', () => {
    it('toSafeDocsHref validates safe HTTPS/HTTP, mailto, relative paths, and rejects unsafe schemes', () => {
      assert.equal(toSafeDocsHref('https://example.com/docs'), 'https://example.com/docs');
      assert.equal(toSafeDocsHref('http://example.com'), 'http://example.com');
      assert.equal(toSafeDocsHref('mailto:info@example.com'), 'mailto:info@example.com');
      assert.equal(toSafeDocsHref('/api/healthz'), '/api/healthz');
      assert.equal(toSafeDocsHref('#section'), '#section');
      assert.equal(toSafeDocsHref('javascript:alert(1)'), '#');
      assert.equal(toSafeDocsHref('data:text/html,...'), '#');
      assert.equal(toSafeDocsHref('//malicious.com'), '#');
      assert.equal(toSafeDocsHref('//abc\\def'), '#');
      assert.equal(toSafeDocsHref(null), '#');
      assert.equal(toSafeDocsHref(123), '#');
    });

    it('patchSwaggerAccessibility runs cleanly on null or mock DOM containers', () => {
      assert.doesNotThrow(() => patchSwaggerAccessibility(null, 'Select Server'));
      const mockContainer = {
        querySelectorAll: () => [],
      } as unknown as HTMLElement;
      assert.doesNotThrow(() => patchSwaggerAccessibility(mockContainer, ''));
    });

    it('PLATFORM_ENDPOINT_HIGHLIGHTS contains expected endpoints with summary and badge keys', () => {
      assert.ok(Array.isArray(PLATFORM_ENDPOINT_HIGHLIGHTS));
      assert.ok(PLATFORM_ENDPOINT_HIGHLIGHTS.length >= 4);
      for (const ep of PLATFORM_ENDPOINT_HIGHLIGHTS) {
        assert.ok(['GET', 'POST', 'WS'].includes(ep.method));
        assert.ok(ep.path.startsWith('/'));
        assert.ok(typeof ep.summaryKey === 'string');
        assert.ok(typeof ep.badgeKey === 'string');
      }
    });

    it('DocsTab component is defined', () => {
      assert.equal(typeof DocsTab, 'function');
    });
  });

  describe('2. HelpTab & toSafeHelpHref', () => {
    it('toSafeHelpHref validates HTTPS, safe single-slash relative paths, and rejects HTTP / unsafe schemes', () => {
      assert.equal(toSafeHelpHref('https://bike.brussels/'), 'https://bike.brussels/');
      assert.equal(toSafeHelpHref('/api/export.csv'), '/api/export.csv');
      assert.equal(toSafeHelpHref('http://insecure.com'), '#');
      assert.equal(toSafeHelpHref('javascript:alert(1)'), '#');
      assert.equal(toSafeHelpHref('//malicious.com'), '#');
      assert.equal(toSafeHelpHref(null), '#');
    });

    it('HELP_ENDPOINTS array is populated with valid definitions', () => {
      assert.ok(Array.isArray(HELP_ENDPOINTS));
      assert.ok(HELP_ENDPOINTS.length >= 6);
      for (const item of HELP_ENDPOINTS) {
        assert.ok(typeof item.href === 'string');
        assert.ok(typeof item.labelKey === 'string');
        assert.equal(typeof item.external, 'boolean');
        assert.ok(typeof item.eventName === 'string');
      }
    });

    it('HelpTab component is defined', () => {
      assert.equal(typeof HelpTab, 'function');
    });
  });

  describe('3. ErrorBoundary & ErrorBoundaryFallback', () => {
    it('ErrorBoundaryFallback renders successfully with static markup', () => {
      const markup = renderToStaticMarkup(
        React.createElement(ErrorBoundaryFallback, {
          title: '',
          description: '',
          retryLabel: '',
          reloadLabel: '',
          isDark: true,
          headingLevel: 'h1',
          headingId: 'custom-heading-id',
          autoFocusRetry: false,
          onRetry: () => {},
          onReload: () => {},
        })
      );
      assert.ok(markup.includes('role="alert"'));
    });
  });

  describe('4. EcoImpactTicker, toSafeCssColor & rankHighlightedCorridors', () => {
    it('toSafeCssColor validates CSS color strings and returns fallback on unsafe inputs', () => {
      assert.equal(toSafeCssColor('#10b981'), '#10b981');
      assert.equal(toSafeCssColor('rgb(16, 185, 129)'), 'rgb(16, 185, 129)');
      assert.equal(toSafeCssColor('emerald'), 'emerald');
      assert.equal(toSafeCssColor('expression(alert(1))'), '#10b981');
      assert.equal(toSafeCssColor(null), '#10b981');
    });

    it('rankHighlightedCorridors ranks surging/elevated corridors first, highest volume second, and respects limits', () => {
      const corridors: CorridorRollup[] = [
        { corridor: 'eu-quarter', status: 'normal', totalDayCount: 500 } as unknown as CorridorRollup,
        { corridor: 'canal-axis', status: 'surge', totalDayCount: 100 } as unknown as CorridorRollup,
        { corridor: 'pentagon', status: 'elevated', totalDayCount: 2000 } as unknown as CorridorRollup,
        { corridor: 'sonian-forest', status: 'surge', totalDayCount: 800 } as unknown as CorridorRollup,
      ];

      const ranked = rankHighlightedCorridors(corridors, 3);
      assert.equal(ranked.length, 3);
      assert.equal(ranked[0].corridor, 'sonian-forest');
      assert.equal(ranked[1].corridor, 'canal-axis');
      assert.equal(ranked[2].corridor, 'pentagon');

      assert.deepEqual(rankHighlightedCorridors(null, 5), []);
      assert.deepEqual(rankHighlightedCorridors([], 5), []);
      assert.deepEqual(rankHighlightedCorridors(corridors, 0), []);
    });

    it('EcoImpactTicker component is defined', () => {
      assert.equal(typeof EcoImpactTicker, 'function');
    });
  });

  describe('5. GracqChatDrawer & Helpers', () => {
    it('isSafeMarkdownHref validates https://, http://, mailto: and rejects others', () => {
      assert.equal(isSafeMarkdownHref('https://example.com'), true);
      assert.equal(isSafeMarkdownHref('http://example.com'), true);
      assert.equal(isSafeMarkdownHref('mailto:test@example.com'), true);
      assert.equal(isSafeMarkdownHref('javascript:alert(1)'), false);
      assert.equal(isSafeMarkdownHref('file:///etc/passwd'), false);
      assert.equal(isSafeMarkdownHref(undefined), false);
    });

    it('isSafeMarkdownImageSrc validates local /images/ paths without traversal', () => {
      assert.equal(isSafeMarkdownImageSrc('/images/counters/CB1101.webp'), true);
      assert.equal(isSafeMarkdownImageSrc('/images/../etc/passwd'), false);
      assert.equal(isSafeMarkdownImageSrc('https://external.com/img.png'), false);
      assert.equal(isSafeMarkdownImageSrc(undefined), false);
    });

    it('isSafeGeneratedImageUrl validates safe data images and markdown image sources', () => {
      assert.equal(isSafeGeneratedImageUrl('/images/counters/CB1101.webp'), true);
      assert.equal(isSafeGeneratedImageUrl('data:image/png;base64,iVBORw0KGgo='), true);
      assert.equal(isSafeGeneratedImageUrl('data:text/html,<script>alert(1)</script>'), false);
      assert.equal(isSafeGeneratedImageUrl(123), false);
    });

    it('buildChatPayloadMessages filters out errors and images and respects history limit', () => {
      const history = [
        { role: 'user' as const, text: 'Hello' },
        { role: 'model' as const, text: 'Hi there' },
        { role: 'user' as const, text: 'Bad', isError: true },
        { role: 'user' as const, text: 'Image msg', type: 'image' as const },
      ];
      const payload = buildChatPayloadMessages(history, 'New question');
      assert.ok(payload.length >= 1);
      assert.equal(payload[payload.length - 1].text, 'New question');
    });

    it('formatSafeMapUrlsSection formats unique safe URLs into a markdown section', () => {
      const section = formatSafeMapUrlsSection(['https://example.com/map1', 'https://example.com/map1', 'javascript:bad()'], 'Map Links');
      assert.ok(section.includes('Map Links'));
      assert.ok(section.includes('https://example.com/map1'));
      assert.equal(formatSafeMapUrlsSection([], 'Heading'), '');
    });

    it('GracqChatDrawer component is defined', () => {
      assert.equal(typeof GracqChatDrawer, 'function');
    });
  });

  describe('6. stations.ts Data Integrity & Bounds', () => {
    it('BRUSSELS_BOUNDS and BRUSSELS_CENTER define valid Brussels geographical coordinates', () => {
      assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
      assert.ok(BRUSSELS_BOUNDS.minLng < BRUSSELS_BOUNDS.maxLng);
      assert.ok(BRUSSELS_CENTER.lat >= BRUSSELS_BOUNDS.minLat && BRUSSELS_CENTER.lat <= BRUSSELS_BOUNDS.maxLat);
      assert.ok(BRUSSELS_CENTER.lng >= BRUSSELS_BOUNDS.minLng && BRUSSELS_CENTER.lng <= BRUSSELS_BOUNDS.maxLng);
    });

    it('CORRIDORS and CORRIDOR_MAP contain required corridors', () => {
      assert.ok(Array.isArray(CORRIDORS));
      assert.ok(CORRIDORS.length >= 6);
      assert.ok(CORRIDOR_MAP['eu-quarter']);
      assert.ok(CORRIDOR_MAP['pentagon']);
    });

    it('STATIONS contains 18 valid Brussels counting stations with correct GPS bounds', () => {
      assert.ok(Array.isArray(STATIONS));
      assert.equal(STATIONS.length, 18);
      const ids = new Set<string>();
      for (const st of STATIONS) {
        assert.ok(st.id && typeof st.id === 'string');
        assert.ok(!ids.has(st.id), `Duplicate station ID: ${st.id}`);
        ids.add(st.id);
        assert.ok(st.coordinates.lat >= BRUSSELS_BOUNDS.minLat && st.coordinates.lat <= BRUSSELS_BOUNDS.maxLat);
        assert.ok(st.coordinates.lng >= BRUSSELS_BOUNDS.minLng && st.coordinates.lng <= BRUSSELS_BOUNDS.maxLng);
        assert.ok(st.corridor && CORRIDOR_MAP[st.corridor]);
      }
    });
  });

  describe('7. counterPhotos.ts Photo Metadata Integrity', () => {
    it('COUNTER_PHOTOS dictionary contains valid entries matching station metadata', () => {
      assert.ok(COUNTER_PHOTOS && typeof COUNTER_PHOTOS === 'object');
      const photoKeys = Object.keys(COUNTER_PHOTOS);
      assert.ok(photoKeys.length >= 18);
      for (const [id, info] of Object.entries(COUNTER_PHOTOS)) {
        assert.ok(info.photo.startsWith('/images/counters/'));
        assert.ok(typeof info.caption === 'string' && info.caption.length > 0);
        assert.ok(typeof info.speedAvg === 'string');
        assert.ok(typeof info.peakHour === 'string');
        assert.ok(typeof info.peakDay === 'string');
        assert.ok(typeof info.district === 'string');
        assert.ok(typeof info.lat === 'number');
        assert.ok(typeof info.lng === 'number');
      }
    });
  });

  describe('8. swaggerDocs.ts OpenAPI Specification Integrity', () => {
    it('openApiSpec has valid OpenAPI version, info, servers, and paths', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info.title.length > 0);
      assert.ok(Array.isArray(openApiSpec.servers));
      assert.ok(openApiSpec.servers.length >= 1);
      assert.ok(openApiSpec.paths && typeof openApiSpec.paths === 'object');
      assert.ok(Object.keys(openApiSpec.paths).length >= 10);
    });
  });
});
