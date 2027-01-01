import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  AnalyticsTab,
  clampSimulatedTemp,
  sanitizeAggregatedStats,
} from '../src/components/AnalyticsTab';
import {
  CounterDetails,
  isValidIsoCalendarDate,
} from '../src/components/CounterDetails';
import {
  DocsTab,
  patchSwaggerAccessibility,
} from '../src/components/DocsTab';
import { ErrorBoundaryFallback } from '../src/components/ErrorBoundary';
import { HelpTab, HELP_ENDPOINTS, toSafeHelpHref } from '../src/components/HelpTab';
import {
  RideabilityCard,
  computeSparklineMetrics,
} from '../src/components/RideabilityCard';
import {
  EcoImpactTicker,
  toSafeCssColor,
} from '../src/components/EcoImpactTicker';
import { I18nProvider } from '../src/i18n/useI18n';
import type { CorridorIntelligenceReport } from '../src/types';

const TARGET_FILES = [
  'src/components/AnalyticsTab.tsx',
  'src/components/CounterDetails.tsx',
  'src/components/DocsTab.tsx',
  'src/components/ErrorBoundary.tsx',
  'src/components/HelpTab.tsx',
  'src/components/RideabilityCard.tsx',
  'src/components/EcoImpactTicker.tsx',
] as const;

describe('[BFBS-HARDEN-R73] CounterDetails calendar validation, timer cleanup & a11y', () => {
  it('isValidIsoCalendarDate accepts real calendar dates and rejects impossible dates', () => {
    assert.equal(isValidIsoCalendarDate('2026-09-08'), true);
    assert.equal(isValidIsoCalendarDate('2024-02-29'), true);
    assert.equal(isValidIsoCalendarDate('2026-02-28'), true);
    assert.equal(isValidIsoCalendarDate('2026-12-31'), true);

    assert.equal(isValidIsoCalendarDate('2026-02-29'), false);
    assert.equal(isValidIsoCalendarDate('2026-02-31'), false);
    assert.equal(isValidIsoCalendarDate('2026-13-01'), false);
    assert.equal(isValidIsoCalendarDate('2026-00-10'), false);
    assert.equal(isValidIsoCalendarDate('2026-04-31'), false);
    assert.equal(isValidIsoCalendarDate('2026-99-99'), false);
    assert.equal(isValidIsoCalendarDate('2026/09/08'), false);
    assert.equal(isValidIsoCalendarDate('not-a-date'), false);
    assert.equal(isValidIsoCalendarDate(null), false);
    assert.equal(isValidIsoCalendarDate(undefined), false);
  });

  it('tracks blob revoke timer in a ref, guards callbacks, and exposes new-tab hint on Maps link', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(CounterDetails, {
          counterId: 'CB1142',
          onClose: () => {},
          isDark: true,
        }),
      ),
    );
    assert.ok(html.includes('id="counter-details-new-tab-hint"'));
    assert.ok(html.includes('aria-describedby="counter-details-new-tab-hint"'));
    assert.ok(html.includes('rel="noopener noreferrer"'));

    const src = fs.readFileSync(path.resolve('src/components/CounterDetails.tsx'), 'utf8');
    assert.ok(src.includes('pendingRevokeRef'));
    assert.ok(src.includes('clearTimeout(pendingRevokeRef.current.timerId)'));
    assert.ok(src.includes('Object.prototype.hasOwnProperty.call(CORRIDOR_MAP, station.corridor)'));
    assert.ok(src.includes('if (isValidIsoCalendarDate(dateStr))'));
    assert.ok(src.includes("typeof onClose === 'function'"));
    assert.ok(src.includes("typeof onSelectCounter === 'function'"));
    assert.ok(src.includes("typeof onCompareStation === 'function'"));
  });
});

describe('[BFBS-HARDEN-R73] AnalyticsTab clamping, non-primitive coercion, prototype safety & blob timer hygiene', () => {
  it('clampSimulatedTemp clamps out-of-range inputs to [-15, 55] and normalizes -0/NaN', () => {
    assert.equal(clampSimulatedTemp('21'), 21);
    assert.equal(clampSimulatedTemp('-15'), -15);
    assert.equal(clampSimulatedTemp('55'), 55);
    assert.equal(clampSimulatedTemp('-100'), -15);
    assert.equal(clampSimulatedTemp('999'), 55);
    assert.equal(clampSimulatedTemp('-0'), 0);
    assert.equal(Object.is(clampSimulatedTemp('-0'), 0), true);
    assert.equal(clampSimulatedTemp(Number.NaN, 21), 21);
    assert.equal(clampSimulatedTemp(Number.POSITIVE_INFINITY, 18), 18);
    assert.equal(clampSimulatedTemp('invalid', 21), 21);
  });

  it('sanitizeAggregatedStats never throws on Object.create(null) or Symbol year fields', () => {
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

    const nullProtoObj = Object.create(null);
    const result = sanitizeAggregatedStats(
      {
        perYearTotals: [
          { year: nullProtoObj, total: 10 },
          { year: Symbol('bad'), total: 20 },
          { year: 2025, total: 13445000 },
          { year: ' 2026 ', total: 500000 },
        ],
      },
      fallback,
    );

    assert.equal(result.perYearTotals.length, 2);
    assert.equal(result.perYearTotals[0].year, '2025');
    assert.equal(result.perYearTotals[1].year, '2026');
    assert.equal(result.perYearTotals[1].remainingProjected, 13010000);
  });

  it('AnalyticsTab guards blob export, prototype lookups & renders clamped aria-valuenow', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(AnalyticsTab, { isDark: true, cardBgClass: 'bg-slate-900' }),
      ),
    );
    assert.ok(html.includes('aria-valuemin="-15"'));
    assert.ok(html.includes('aria-valuemax="55"'));
    assert.ok(html.includes('aria-valuenow="21"'));

    const src = fs.readFileSync(path.resolve('src/components/AnalyticsTab.tsx'), 'utf8');
    assert.ok(src.includes("typeof URL.createObjectURL !== 'function'"));
    assert.ok(src.includes('if (link.parentNode)'));
    assert.ok(src.includes('aria-valuenow={clampSimulatedTemp(simulatedTemp, 21)}'));
    assert.ok(src.includes('Object.prototype.hasOwnProperty.call(YEAR_DOT_COLORS, yr)'));
    assert.ok(src.includes('Object.prototype.hasOwnProperty.call(SHORT_STATION_NAMES, selectedIsolatedCounter)'));
    assert.ok(src.includes('Object.prototype.hasOwnProperty.call(COUNTER_PHOTOS, safeIsolatedId)'));
    assert.ok(src.includes('Object.prototype.hasOwnProperty.call(liveStationMap, safeIsolatedId)'));
    assert.ok(src.includes('safeTrimmedString(c.name'));
  });
});

describe('[BFBS-HARDEN-R73] DocsTab case-insensitive _blank rel hardening & observer re-entrancy guard', () => {
  it('patchSwaggerAccessibility adds noopener noreferrer for mixed-case and padded target="_BLANK"', () => {
    const createMockAnchor = (attrs: Record<string, string | null>) => {
      const store = new Map<string, string | null>(Object.entries(attrs));
      return {
        getAttribute: (k: string) => (store.has(k) ? store.get(k) ?? null : null),
        setAttribute: (k: string, v: string) => store.set(k, v),
        removeAttribute: (k: string) => store.delete(k),
      };
    };

    const upperBlank = createMockAnchor({
      href: 'https://example.org/docs',
      target: '_BLANK',
      rel: null,
    });
    const paddedBlank = createMockAnchor({
      href: 'https://example.org/spec',
      target: ' _Blank ',
      rel: 'external',
    });
    const selfTarget = createMockAnchor({
      href: 'https://example.org/local',
      target: '_self',
      rel: null,
    });

    const container = {
      querySelectorAll: (sel: string) => {
        if (sel === 'a[target]') return [upperBlank, paddedBlank, selfTarget];
        return [];
      },
    } as unknown as HTMLElement;

    patchSwaggerAccessibility(container, 'Server');

    assert.equal(upperBlank.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(paddedBlank.getAttribute('rel'), 'external noopener noreferrer');
    assert.equal(selfTarget.getAttribute('rel'), null);
  });

  it('DocsTab guards MutationObserver against self-mutation re-entrancy and renders cleanly', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(DocsTab, { isDark: true, cardBgClass: 'bg-slate-900' }),
      ),
    );
    assert.ok(html.includes('swagger-ui-spa-container'));

    const src = fs.readFileSync(path.resolve('src/components/DocsTab.tsx'), 'utf8');
    assert.ok(src.includes('let isPatching = false;'));
    assert.ok(src.includes('observer?.takeRecords?.()'));
  });
});

describe('[BFBS-HARDEN-R73] ErrorBoundary control-char headingId guard', () => {
  it('falls back to default headingId when headingId contains ASCII or C1 control characters', () => {
    const htmlAscii = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'View unavailable',
        description: 'Please retry.',
        retryLabel: 'Retry',
        reloadLabel: 'Reload',
        headingId: 'bad\u0000id',
        onRetry: () => {},
      }),
    );
    assert.ok(htmlAscii.includes('id="error-boundary-heading"'));
    assert.ok(htmlAscii.includes('aria-labelledby="error-boundary-heading"'));

    const htmlC1 = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'View unavailable',
        description: 'Please retry.',
        retryLabel: 'Retry',
        reloadLabel: 'Reload',
        headingId: 'bad\u0085id',
        onRetry: () => {},
      }),
    );
    assert.ok(htmlC1.includes('id="error-boundary-heading"'));
  });
});

describe('[BFBS-HARDEN-R73] HelpTab embedded-credential URL rejection & external download guard', () => {
  it('toSafeHelpHref rejects HTTPS URLs with embedded username or password credentials', () => {
    assert.equal(toSafeHelpHref('https://user:pass@example.org/data'), '#');
    assert.equal(toSafeHelpHref('https://token@example.org/data'), '#');
    assert.equal(toSafeHelpHref('https://example.org/data'), 'https://example.org/data');
    assert.equal(toSafeHelpHref('/api/export.csv'), '/api/export.csv');
  });

  it('HELP_ENDPOINTS restricts download attribute to non-external safe relative paths', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(HelpTab, { isDark: false, cardBgClass: 'bg-white' }),
      ),
    );
    assert.ok(html.includes('download="brussels-bike-counters-live.csv"'));

    for (const ep of HELP_ENDPOINTS) {
      if (ep.download) {
        assert.equal(ep.external, false, `${ep.labelKey} with download must not be external`);
        assert.ok(toSafeHelpHref(ep.href).startsWith('/'), `${ep.labelKey} download must be same-origin relative path`);
      }
    }
  });
});

describe('[BFBS-HARDEN-R73] RideabilityCard tiny chartH sparkline bounds & blank gear tip filtering', () => {
  it('computeSparklineMetrics clamps polyline y-coordinates within [0, safeH] even when chartH < 8', () => {
    const metrics = computeSparklineMetrics(
      [
        {
          time: '2026-09-15T08:00',
          temperature: 15,
          precipitationProbability: 20,
          precipitation: 0,
          windSpeed: 10,
          windGusts: 0,
          weatherCode: 1,
          isDay: true,
          rideabilityScore: 80,
          rideabilityTier: 'Optimal',
        },
        {
          time: '2026-09-15T09:00',
          temperature: 16,
          precipitationProbability: 50,
          precipitation: 0,
          windSpeed: 20,
          windGusts: 60,
          weatherCode: 2,
          isDay: true,
          rideabilityScore: 70,
          rideabilityTier: 'Good',
        },
      ],
      100,
      4,
    );

    const coords = metrics.windLinePoints.split(' ').map((pair) => {
      const [x, y] = pair.split(',').map(Number);
      return { x, y };
    });
    assert.equal(coords.length, 2);
    for (const pt of coords) {
      assert.ok(Number.isFinite(pt.x) && pt.x >= 0 && pt.x <= 100);
      assert.ok(Number.isFinite(pt.y) && pt.y >= 0 && pt.y <= 4);
    }
  });

  it('RideabilityCard renders cleanly without empty list items on whitespace gearTips', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(RideabilityCard, {
          isDark: true,
          isLoading: false,
          onRefresh: () => {},
          weather: {
            source: 'live',
            updatedAt: '2026-09-15T08:30:00Z',
            temperature: 17,
            apparentTemperature: 17,
            humidity: 60,
            precipitation: 0,
            windSpeed: 12,
            windGusts: 20,
            weatherCode: 1,
            condition: 'Partly Cloudy',
            isDay: true,
            rideabilityScore: 85,
            rideabilityTier: 'Optimal',
            impactPct: '+18%',
            hourly: [],
            gearTips: ['   ', 'Bring lights'],
            bestRideWindow: null,
          } as any,
        }),
      ),
    );
    assert.ok(html.includes('Bring lights'));
    assert.ok(!html.includes('NaN'));
  });
});

describe('[BFBS-HARDEN-R73] EcoImpactTicker strict hex length validation & dark-mode ring offset', () => {
  it('toSafeCssColor rejects invalid 5-digit and 7-digit hex strings while allowing valid 3/4/6/8 hex', () => {
    assert.equal(toSafeCssColor('#fff'), '#fff');
    assert.equal(toSafeCssColor('#ffff'), '#ffff');
    assert.equal(toSafeCssColor('#10b981'), '#10b981');
    assert.equal(toSafeCssColor('#10b981cc'), '#10b981cc');
    assert.equal(toSafeCssColor('rgba(16, 185, 129, 0.5)'), 'rgba(16, 185, 129, 0.5)');
    assert.equal(toSafeCssColor('emerald'), 'emerald');

    assert.equal(toSafeCssColor('#12345'), '#10b981');
    assert.equal(toSafeCssColor('#1234567'), '#10b981');
    assert.equal(toSafeCssColor('#123456789'), '#10b981');
    assert.equal(toSafeCssColor('url(javascript:alert(1))'), '#10b981');
  });

  it('EcoImpactTicker applies matching ring-offset class in dark and light modes', () => {
    const report: CorridorIntelligenceReport = {
      generatedAt: '2026-09-15T08:30:00Z',
      networkTotals: { activeStations: 10, totalStations: 18, dayCount: 12000, hourCount: 1100 },
      ecoImpact: { estimatedKmCycled: 45000, co2AvoidedKg: 5400, co2AvoidedTonnes: 5.4, carCommutesAvoided: 3600 },
      corridors: [],
    } as any;

    const darkHtml = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(EcoImpactTicker, {
          report,
          isDark: true,
          onOpenShare: () => {},
        }),
      ),
    );
    assert.ok(darkHtml.includes('focus-visible:ring-offset-slate-900'));

    const lightHtml = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(EcoImpactTicker, {
          report,
          isDark: false,
          onOpenShare: () => {},
        }),
      ),
    );
    assert.ok(lightHtml.includes('focus-visible:ring-offset-white'));
  });
});

describe('[BFBS-HARDEN-R73] Static security & architecture boundaries across target files', () => {
  it('contains zero server.ts imports, zero dangerous DOM sinks, and zero LAN IPs', () => {
    for (const relPath of TARGET_FILES) {
      const content = fs.readFileSync(path.resolve(relPath), 'utf8');
      assert.ok(!/from\s+['"][^'"]*server(\.ts|\.js)?['"]/.test(content), `${relPath} must not import server`);
      assert.ok(!/dangerouslySetInnerHTML|innerHTML|outerHTML|document\.write|\beval\s*\(|new Function\s*\(/.test(content), `${relPath} has unsafe DOM sink`);
      assert.ok(!/192\.168\.|10\.0\.|172\.16\./.test(content), `${relPath} must not contain LAN IPs`);
    }
  });
});
