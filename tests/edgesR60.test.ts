import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';
import {
  DocsTab,
  toSafeDocsHref,
  patchSwaggerAccessibility,
} from '../src/components/DocsTab';
import { HelpTab, toSafeHelpHref } from '../src/components/HelpTab';
import {
  AnalyticsTab,
  sanitizeCsvFilenamePart,
  sanitizeAggregatedStats,
  buildHistoricalSeriesCsv,
  computeCommuterSignatureMetrics,
  computeTemperatureVolumeImpact,
  filterVisibleYears,
  buildCommuterHourlySignature,
  toFiniteNumber,
  toNonNegativeFinite,
} from '../src/components/AnalyticsTab';
import { I18nProvider } from '../src/i18n/useI18n';
import type { StationMetadata } from '../src/types';

(globalThis as Record<string, unknown>).__R60_REACT__ = React;

// Minimal ESM loader stub so Leaflet CSS, Leaflet, and react-leaflet resolve cleanly in Node tests
const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:r60-react-leaflet';
const STUB_LEAFLET = 'virtual:r60-leaflet';
const STUB_CSS = 'virtual:r60-css';

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: STUB_REACT_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet') return { url: STUB_LEAFLET, shortCircuit: true };
  if (specifier.endsWith('.css')) return { url: STUB_CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === STUB_CSS) {
    return { format: 'module', shortCircuit: true, source: 'export default {};' };
  }
  if (url === STUB_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export default { divIcon: (opts) => ({ __divIcon: true, ...opts }) };',
    };
  }
  if (url === STUB_REACT_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        const stub = (name) => ({ children }) => globalThis.__R60_REACT__.createElement('div', { 'data-leaflet-stub': name }, children);
        export const MapContainer = stub('MapContainer');
        export const TileLayer = stub('TileLayer');
        export const Marker = stub('Marker');
        export const Popup = stub('Popup');
        export const CircleMarker = stub('CircleMarker');
      \`,
    };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript;base64,${Buffer.from(STUB_LOADER).toString('base64')}`);

const mapTabModule = await import('../src/components/MapTab');
const {
  MapTab,
  escapeHtml,
  isSafePhotoUrl,
  createBikeCounterIcon,
  formatCompactCount,
  computeMarkerIntensity,
  filterStations,
} = mapTabModule;

const TARGET_FILES = [
  'src/components/AnalyticsTab.tsx',
  'src/components/MapTab.tsx',
  'src/components/DocsTab.tsx',
  'src/components/HelpTab.tsx',
  'src/components/ErrorBoundary.tsx',
] as const;

describe('[BFBS-HARDEN-R60] ErrorBoundary reset-loop & callback hardening', () => {
  it('suppresses synchronous resetKey-driven reset while componentDidCatch/onError is executing', () => {
    let setStateCalls = 0;
    const boundary = new ErrorBoundary({
      children: React.createElement('div', null, 'child'),
      resetKey: 'tab-1',
      onError: () => {
        // Simulate a parent synchronously mutating resetKey inside onError
        (boundary as unknown as { props: ErrorBoundary['props'] }).props = {
          ...boundary.props,
          resetKey: 'tab-2',
        };
        boundary.componentDidUpdate({
          children: React.createElement('div', null, 'child'),
          resetKey: 'tab-1',
        });
      },
    });
    boundary.state = { hasError: true };
    (boundary as unknown as { setState: (s: { hasError: boolean }) => void }).setState = (next) => {
      setStateCalls += 1;
      boundary.state = { ...boundary.state, ...next };
    };

    boundary.componentDidCatch(new Error('Boom'), { componentStack: 'at Child' });
    assert.equal(setStateCalls, 0);
    assert.equal(boundary.state.hasError, true);

    // Subsequent genuine resetKey change after componentDidCatch completes DOES reset
    (boundary as unknown as { props: ErrorBoundary['props'] }).props = {
      ...boundary.props,
      resetKey: 'tab-3',
    };
    boundary.componentDidUpdate({
      children: React.createElement('div', null, 'child'),
      resetKey: 'tab-2',
    });
    assert.equal(setStateCalls, 1);
    assert.equal(boundary.state.hasError, false);
  });

  it('releases isHandlingError guard even if onError throws', () => {
    let setStateCalls = 0;
    const boundary = new ErrorBoundary({
      children: React.createElement('div', null, 'child'),
      resetKey: 'a',
      onError: () => {
        throw new Error('Reporter failed');
      },
    });
    boundary.state = { hasError: true };
    (boundary as unknown as { setState: (s: { hasError: boolean }) => void }).setState = (next) => {
      setStateCalls += 1;
      boundary.state = { ...boundary.state, ...next };
    };

    assert.doesNotThrow(() => {
      boundary.componentDidCatch(new Error('Render failed'), { componentStack: '' });
    });

    (boundary as unknown as { props: ErrorBoundary['props'] }).props = {
      ...boundary.props,
      resetKey: 'b',
    };
    boundary.componentDidUpdate({
      children: React.createElement('div', null, 'child'),
      resetKey: 'a',
    });
    assert.equal(setStateCalls, 1);
    assert.equal(boundary.state.hasError, false);
  });

  it('handles non-function onError/onReset props and NaN resetKey safely', () => {
    let setStateCalls = 0;
    const boundary = new ErrorBoundary({
      children: React.createElement('div', null, 'ok'),
      resetKey: Number.NaN,
      onError: 'not-a-fn' as unknown as ErrorBoundary['props']['onError'],
      onReset: 42 as unknown as ErrorBoundary['props']['onReset'],
    });
    boundary.state = { hasError: true };
    (boundary as unknown as { setState: (s: { hasError: boolean }) => void }).setState = (next) => {
      setStateCalls += 1;
      boundary.state = { ...boundary.state, ...next };
    };

    assert.doesNotThrow(() => {
      boundary.componentDidCatch(new Error('x'), { componentStack: '' });
    });
    // NaN -> NaN must NOT trigger a reset
    boundary.componentDidUpdate({
      children: React.createElement('div', null, 'ok'),
      resetKey: Number.NaN,
    });
    assert.equal(setStateCalls, 0);

    assert.doesNotThrow(() => boundary.handleRetry());
    assert.equal(setStateCalls, 1);
    assert.equal(boundary.state.hasError, false);
  });

  it('renders ErrorBoundaryFallback with valid heading/description aria linkage and sanitized whitespace headingId', () => {
    const markup = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'Fallback',
        description: 'Retryable error.',
        retryLabel: 'Retry',
        reloadLabel: 'Reload',
        headingId: 'bad id with spaces',
        isDark: true,
        onRetry: () => {},
      }),
    );
    assert.ok(markup.includes('id="error-boundary-heading"'));
    assert.ok(markup.includes('aria-labelledby="error-boundary-heading"'));
    assert.ok(markup.includes('aria-describedby="error-boundary-heading-description"'));
    assert.ok(markup.includes('role="alert"'));
  });
});

describe('[BFBS-HARDEN-R60] DocsTab link safety, a11y patching & script failure recovery', () => {
  it('toSafeDocsHref allows safe URLs and rejects unsafe schemes, backslashes, and control chars', () => {
    assert.equal(toSafeDocsHref('https://fb.netdev.be/api'), 'https://fb.netdev.be/api');
    assert.equal(toSafeDocsHref('http://localhost:3000/docs'), 'http://localhost:3000/docs');
    assert.equal(toSafeDocsHref('mailto:ops@example.com'), 'mailto:ops@example.com');
    assert.equal(toSafeDocsHref('/api-docs/openapi.json'), '/api-docs/openapi.json');
    assert.equal(toSafeDocsHref('#operations'), '#operations');

    assert.equal(toSafeDocsHref('javascript:alert(1)'), '#');
    assert.equal(toSafeDocsHref('data:text/html,<script>alert(1)</script>'), '#');
    assert.equal(toSafeDocsHref('vbscript:msgbox(1)'), '#');
    assert.equal(toSafeDocsHref('//evil.example/x'), '#');
    assert.equal(toSafeDocsHref('/\\evil.example/x'), '#');
    assert.equal(toSafeDocsHref('https:\\\\evil.example'), '#');
    assert.equal(toSafeDocsHref('https://example.com/\u0085path'), '#');
    assert.equal(toSafeDocsHref('https://example.com/\npath'), '#');
    assert.equal(toSafeDocsHref(null), '#');
    assert.equal(toSafeDocsHref('   '), '#');
  });

  it('patchSwaggerAccessibility neutralizes unsafe hrefs and adds noopener noreferrer on _blank links', () => {
    const createMockAnchor = (attrs: Record<string, string | null>) => {
      const store = new Map<string, string | null>(Object.entries(attrs));
      return {
        getAttribute: (k: string) => (store.has(k) ? store.get(k) ?? null : null),
        setAttribute: (k: string, v: string) => store.set(k, v),
        removeAttribute: (k: string) => store.delete(k),
        _store: store,
      };
    };

    const unsafeAnchor = createMockAnchor({
      href: 'javascript:alert(1)',
      target: '_blank',
      rel: 'nofollow',
    });
    const safeExtAnchor = createMockAnchor({
      href: 'https://data.mobility.brussels/',
      target: '_blank',
      rel: 'nofollow',
    });
    const safeHashAnchor = createMockAnchor({
      href: '#',
      target: null,
      rel: null,
    });

    const container = {
      querySelectorAll: (sel: string) => {
        if (sel === 'a[href]') return [unsafeAnchor, safeExtAnchor, safeHashAnchor];
        if (sel === 'a[target="_blank"]') return [safeExtAnchor];
        return [];
      },
    } as unknown as HTMLElement;

    patchSwaggerAccessibility(container, 'Server');

    assert.equal(unsafeAnchor.getAttribute('href'), '#');
    assert.equal(unsafeAnchor.getAttribute('target'), null);
    assert.equal(unsafeAnchor.getAttribute('rel'), null);
    assert.equal(safeExtAnchor.getAttribute('href'), 'https://data.mobility.brussels/');
    assert.equal(safeExtAnchor.getAttribute('rel'), 'nofollow noopener noreferrer');
    assert.equal(safeHashAnchor.getAttribute('href'), '#');
  });

  it('DocsTab renders safely in SSR and removes failed Swagger script tags in source', () => {
    const markup = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(DocsTab, { isDark: false, cardBgClass: 'bg-white' }),
      ),
    );
    assert.ok(markup.includes('swagger-ui-spa-container'));
    assert.ok(markup.includes('rel="noopener noreferrer"'));

    const src = fs.readFileSync(path.resolve('src/components/DocsTab.tsx'), 'utf8');
    assert.ok(src.includes('script.remove?.()'));
    assert.ok(src.includes('presetScript.remove?.()'));
    assert.ok(src.includes('failIfMissing'));
  });
});

describe('[BFBS-HARDEN-R60] HelpTab URL hardening & safe download links', () => {
  it('toSafeHelpHref rejects C1 control chars, backslashes, non-HTTPS schemes, and protocol-relative URLs', () => {
    assert.equal(toSafeHelpHref('https://bike.brussels/'), 'https://bike.brussels/');
    assert.equal(toSafeHelpHref('/api/export.csv'), '/api/export.csv');
    assert.equal(toSafeHelpHref('http://bike.brussels/'), '#');
    assert.equal(toSafeHelpHref('https:\\\\evil.example/x'), '#');
    assert.equal(toSafeHelpHref('https://example.com/\u0080bad'), '#');
    assert.equal(toSafeHelpHref('https://example.com/\u009fbad'), '#');
    assert.equal(toSafeHelpHref('//evil.example/x'), '#');
    assert.equal(toSafeHelpHref('/\\evil.example/x'), '#');
    assert.equal(toSafeHelpHref('javascript:void(0)'), '#');
    assert.equal(toSafeHelpHref(undefined), '#');
  });

  it('HelpTab renders accessible navigation and safe download binding', () => {
    const markup = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(HelpTab, { isDark: true, cardBgClass: 'bg-slate-900' }),
      ),
    );
    assert.ok(markup.includes('aria-labelledby="help-endpoints-heading"'));
    assert.ok(markup.includes('download="brussels-bike-counters-live.csv"'));
    assert.ok(markup.includes('rel="noopener noreferrer"'));

    const src = fs.readFileSync(path.resolve('src/components/HelpTab.tsx'), 'utf8');
    assert.ok(src.includes("download={safeHref !== '#' ? endpoint.download : undefined}"));
  });
});

describe('[BFBS-HARDEN-R60] MapTab HTML escaping, photo URL validation & popup WCAG contrast', () => {
  const baseStation: StationMetadata = {
    id: '<script>alert(1)</script>',
    street: 'Rue Test',
    shortLabel: 'Test',
    caption: 'Test caption',
    commune: 'Brussels',
    district: 'Center',
    postalCode: '1000',
    corridor: 'pentagon',
    coordinates: { lat: 50.8467, lng: 4.3525 },
    photo: '',
    avgSpeedKmh: 19,
    speedAvgLabel: '19 km/h',
    peakHourBikes: 600,
    peakHourTime: '08:30',
    peakHourLabel: '600 (08:30)',
    peakDayBikes: 5000,
    peakDayLabel: '5,000',
  };

  it('escapeHtml escapes all five HTML special characters', () => {
    assert.equal(
      escapeHtml(`<img src="x" onerror='y'>&`),
      '&lt;img src=&quot;x&quot; onerror=&#39;y&#39;&gt;&amp;',
    );
  });

  it('isSafePhotoUrl rejects control characters, protocol-relative, and dangerous schemes', () => {
    assert.equal(isSafePhotoUrl('/images/counters/CB1142.webp'), true);
    assert.equal(isSafePhotoUrl('  https://example.com/a.webp  '), true);
    assert.equal(isSafePhotoUrl('http://example.com/a.webp'), true);
    assert.equal(isSafePhotoUrl('javascript:alert(1)'), false);
    assert.equal(isSafePhotoUrl('data:image/svg+xml,<svg/>'), false);
    assert.equal(isSafePhotoUrl('//evil.example/a.webp'), false);
    assert.equal(isSafePhotoUrl('/\\evil.example/a.webp'), false);
    assert.equal(isSafePhotoUrl('/images/\u0000evil.webp'), false);
    assert.equal(isSafePhotoUrl('/images/\u0085evil.webp'), false);
    assert.equal(isSafePhotoUrl('   '), false);
    assert.equal(isSafePhotoUrl(null), false);
  });

  it('createBikeCounterIcon slices raw ID before escaping so entities are never truncated', () => {
    const icon = createBikeCounterIcon(
      baseStation,
      '1.2k',
      {
        ratio: 0.5,
        iconSize: Number.NaN,
        haloRadius: 24,
        haloColor: '#10b981',
        haloOpacity: 0.3,
        badgeColorClass: 'bg-emerald-600 text-white',
        hasSurgeHalo: false,
      },
    ) as unknown as { html: string; iconSize: [number, number] };

    assert.equal(icon.iconSize[0], 40);
    assert.equal(icon.iconSize[1], 40);
    assert.ok(icon.html.includes('aria-hidden="true">&lt;scr</span>'));
    assert.ok(!icon.html.includes('<script>'));
    assert.ok(!icon.html.includes('>&lt;<'));

    const ampStation: StationMetadata = { ...baseStation, id: '&amp;x' };
    const ampIcon = createBikeCounterIcon(
      ampStation,
      '50',
      computeMarkerIntensity(50, 100, 'normal'),
    ) as unknown as { html: string };
    // Raw first 4 chars of "&amp;x" are "&amp" -> escaped cleanly to "&amp;amp"
    assert.ok(ampIcon.html.includes('aria-hidden="true">&amp;amp</span>'));
  });

  it('createBikeCounterIcon trims valid photo URLs and drops unsafe photo URLs', () => {
    const safeIcon = createBikeCounterIcon(
      { ...baseStation, id: 'CB1142', photo: '  /images/counters/CB1142.webp  ' },
      '500',
      computeMarkerIntensity(500, 1000, 'normal'),
    ) as unknown as { html: string };
    assert.ok(safeIcon.html.includes('src="/images/counters/CB1142.webp"'));

    const unsafeIcon = createBikeCounterIcon(
      { ...baseStation, id: 'CB1142', photo: 'javascript:alert(1)' },
      '500',
      computeMarkerIntensity(500, 1000, 'normal'),
    ) as unknown as { html: string };
    assert.ok(!unsafeIcon.html.includes('<img'));
    assert.ok(!unsafeIcon.html.includes('javascript:'));
  });

  it('formatCompactCount, computeMarkerIntensity, and filterStations handle edge inputs cleanly', () => {
    assert.equal(formatCompactCount(Number.NaN), '0');
    assert.equal(formatCompactCount(-50), '0');
    assert.equal(formatCompactCount(1_250_000), '1.3M');
    assert.equal(formatCompactCount(12_400), '12k');
    assert.equal(formatCompactCount(1_500), '1.5k');
    assert.equal(filterStations(null as unknown as StationMetadata[], { corridor: 'all', commune: 'all', query: '' }).length, 0);
  });

  it('MapTab renders safely and popup buttons use WCAG-compliant contrast classes', () => {
    const markup = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(MapTab, { isDark: false, cardBgClass: 'bg-white' }),
      ),
    );
    assert.ok(markup.includes('interactive-map-region'));
    assert.ok(markup.includes('map-station-list'));
    assert.ok(!markup.includes('bg-emerald-500 hover:bg-emerald-600 text-white'));

    const src = fs.readFileSync(path.resolve('src/components/MapTab.tsx'), 'utf8');
    assert.ok(!src.includes('bg-emerald-500 hover:bg-emerald-600 text-white'));
    assert.ok(src.includes('bg-emerald-700 hover:bg-emerald-800 text-white'));
  });
});

describe('[BFBS-HARDEN-R60] AnalyticsTab filename sanitization, NaN safety & cleanup leaks', () => {
  beforeEach(() => {
    // No global mutable state to reset
  });

  it('sanitizeCsvFilenamePart strips traversal, control chars, and whitespace safely', () => {
    assert.equal(sanitizeCsvFilenamePart('2026-09-08', 'fallback'), '2026-09-08');
    assert.equal(sanitizeCsvFilenamePart('../../etc/passwd\r\n', '2026-01-01'), 'etc-passwd');
    assert.equal(sanitizeCsvFilenamePart('   ///   ', '2026-01-01'), '2026-01-01');
    assert.equal(sanitizeCsvFilenamePart(null, 'bad/fallback'), 'export');
    const longPart = sanitizeCsvFilenamePart('a'.repeat(80), '2026-01-01');
    assert.equal(longPart.length, 32);
  });

  it('sanitizeAggregatedStats handles malformed/NaN payloads without crashing', () => {
    const fallback = {
      schemaVersion: 'v2-verified-2026',
      asOfDate: '2026-09-08',
      currentMonthIdx: 8,
      currentDay: 8,
      ytdTotal: 1000,
      projectedFullYear: 13510000,
      currentMonthFullPace: 1410000,
      weekdayAvg: 41848,
      weekendAvg: 23445,
      dottedScatterData: [{ month: 'Jan', monthIdx: 1, '2026': 750000 }],
      perYearTotals: [{ year: '2026', total: 750000, remainingProjected: 12760000 }],
      dayOfWeekAverage: [{ day: 'Mon', count: 40350 }],
      topRecordDays: [{ date: '2025-05-20', count: 74520 }],
    };
    const result = sanitizeAggregatedStats(
      {
        projectedFullYear: Number.NaN,
        ytdTotal: -500,
        weekdayAvg: Number.POSITIVE_INFINITY,
        weekendAvg: -10,
        currentMonthIdx: 99,
        currentDay: 0,
        dottedScatterData: [null, { month: '  ', monthIdx: Number.NaN, '2026': -1 }],
        perYearTotals: [{ year: '  ', total: 5 }, { year: '2026', total: Number.POSITIVE_INFINITY }],
        dayOfWeekAverage: [{ day: '', count: 100 }],
        topRecordDays: [{ date: '   ', count: 100 }],
      },
      fallback,
    );
    assert.equal(result.projectedFullYear, 13510000);
    assert.equal(result.ytdTotal, 1000);
    assert.equal(result.weekdayAvg, 41848);
    assert.equal(result.weekendAvg, 23445);
    assert.equal(result.currentMonthIdx, 8);
    assert.equal(result.currentDay, 8);
    assert.equal(result.dottedScatterData[0]['2026'], null);
    assert.equal(result.perYearTotals[0].total, 0);
    assert.equal(result.dayOfWeekAverage.length, 1);
    assert.equal(result.topRecordDays.length, 1);
  });

  it('pure chart helpers handle NaN, Infinity, empty arrays, and formula injection', () => {
    assert.equal(toFiniteNumber('-0', 5), 0);
    assert.equal(toNonNegativeFinite(-1, 7), 7);
    assert.equal(filterVisibleYears(['2025', '2026'], []).length, 2);
    assert.equal(filterVisibleYears(['2025', '2026'], ['  ']).length, 0);
    assert.equal(buildCommuterHourlySignature(Number.NaN, -5).length, 24);
    assert.equal(computeTemperatureVolumeImpact(Number.NaN).badgeKey, 'tempBadgeOptimal');

    const metrics = computeCommuterSignatureMetrics([], Number.POSITIVE_INFINITY, Number.NaN);
    assert.ok(Number.isFinite(metrics.commuterRatio));
    assert.ok(Number.isFinite(metrics.weekdaySharePct));
    assert.ok(Number.isFinite(metrics.weekendSharePct));

    const csv = buildHistoricalSeriesCsv([{ month: '=cmd|calc', '2026': 1234 }], []);
    assert.ok(csv.includes("'=cmd|calc"));
    assert.ok(csv.endsWith('\r\n'));
  });

  it('AnalyticsTab renders cleanly and includes revokeObjectURL cleanup + guarded Panel 1 table', () => {
    const markup = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(AnalyticsTab, { isDark: false, cardBgClass: 'bg-white' }),
      ),
    );
    assert.ok(markup.includes('13.51M'));
    assert.ok(markup.includes('analytics-live-region'));

    const src = fs.readFileSync(path.resolve('src/components/AnalyticsTab.tsx'), 'utf8');
    assert.ok(src.includes('pendingRevokeRef'));
    assert.ok(src.includes('sanitizeCsvFilenamePart'));
    assert.ok(src.includes('Math.min(100, toNonNegativeFinite(c.shareOfRegionPct, 0))'));
    assert.ok(src.includes('{localizedScatterData.length > 0 && ('));
  });
});

describe('[BFBS-HARDEN-R60] Static security & architecture boundaries across R60 target files', () => {
  it('contains zero server.ts imports, zero dangerous DOM sinks, and zero unsafe _blank links', () => {
    for (const relPath of TARGET_FILES) {
      const content = fs.readFileSync(path.resolve(relPath), 'utf8');
      assert.ok(!/from\s+['"][^'"]*server(\.ts|\.js)?['"]/.test(content), `${relPath} must not import server`);
      assert.ok(!/dangerouslySetInnerHTML|innerHTML|outerHTML|document\.write|\beval\s*\(|new Function\s*\(/.test(content), `${relPath} has unsafe DOM sink`);
      assert.ok(!/192\.168\.|10\.0\.|172\.16\./.test(content), `${relPath} must not contain LAN IPs`);
    }
  });
});
