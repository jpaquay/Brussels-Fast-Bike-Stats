import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  RideabilityCard,
  type RideabilityCardProps,
} from '../src/components/RideabilityCard';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import type {
  BrusselsWeatherReport,
  HourlyForecastPoint,
  RideabilityTier,
} from '../src/services/weatherEngine';
import {
  DEFAULT_LANG,
  LANG_LOCALES,
  MONTH_LABELS,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeGearTipForLang,
  localizeMomentumForLang,
  localizeMonthFullForLang,
  localizeWeatherConditionForLang,
  translate,
  type SupportedLang,
} from '../src/i18n/translations';

// ---------------------------------------------------------------------------
// Fixtures & render helpers (zero extra test dependencies)
// ---------------------------------------------------------------------------

function makeHourlyPoint(
  overrides: Partial<HourlyForecastPoint> = {},
): HourlyForecastPoint {
  return {
    time: '2026-09-15T08:00',
    temperature: 17,
    precipitationProbability: 15,
    precipitation: 0,
    windSpeed: 12,
    windGusts: 20,
    weatherCode: 2,
    isDay: true,
    rideabilityScore: 86,
    rideabilityTier: 'Optimal',
    ...overrides,
  };
}

function makeHourlySeries(count: number, startHour = 8): HourlyForecastPoint[] {
  return Array.from({ length: count }, (_, idx) => {
    const totalHours = startHour + idx;
    const dayOffset = Math.floor(totalHours / 24);
    const hour = totalHours % 24;
    const day = String(15 + dayOffset).padStart(2, '0');
    const hh = String(hour).padStart(2, '0');
    return makeHourlyPoint({
      time: `2026-09-${day}T${hh}:00`,
      temperature: 15 + (idx % 6),
      precipitationProbability: (idx * 10) % 100,
      windSpeed: 10 + (idx % 12),
      windGusts: 18 + (idx % 20),
    });
  });
}

function makeWeatherReport(
  overrides: Partial<BrusselsWeatherReport> = {},
): BrusselsWeatherReport {
  return {
    city: 'Brussels',
    temperature: 18,
    apparentTemperature: 17.5,
    humidity: 58,
    windSpeed: 14,
    windGusts: 24,
    rain: 0,
    precipitation: 0,
    cloudCover: 25,
    weatherCode: 1,
    isDay: true,
    condition: 'Sunny & Clear',
    impactPct: '+12%',
    rideabilityScore: 88,
    rideabilityTier: 'Optimal',
    bestRideWindow: {
      startTime: '2026-09-15T10:00',
      endTime: '2026-09-15T12:00',
      startLabel: '10:00',
      endLabel: '12:00',
      score: 92,
      tier: 'Optimal',
      avgTemperature: 19,
      maxPrecipitationProbability: 10,
      maxWindGusts: 22,
      summary: 'Dry mild window',
    },
    gearTips: [
      'Sunglasses recommended for bright cycling lanes.',
      'Light windbreaker is optional.',
    ],
    hourly: makeHourlySeries(6, 8),
    updatedAt: '2026-09-15T08:30:00.000Z',
    source: 'live',
    stale: false,
    ...overrides,
  };
}

function withLang<T>(lang: SupportedLang, fn: () => T): T {
  const globalObj = globalThis as unknown as {
    window?: unknown;
    navigator?: unknown;
  };
  const prevWindow = globalObj.window;
  const hadWindow = Object.prototype.hasOwnProperty.call(globalObj, 'window');

  globalObj.window = {
    location: {
      search: `?lang=${lang}`,
      href: `https://fb.netdev.be/?lang=${lang}`,
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {},
    },
  };

  try {
    return fn();
  } finally {
    if (hadWindow) {
      globalObj.window = prevWindow;
    } else {
      delete globalObj.window;
    }
  }
}

function renderCard(
  props: Partial<RideabilityCardProps> = {},
  lang: SupportedLang = DEFAULT_LANG,
): string {
  const resolved: RideabilityCardProps = {
    weather: makeWeatherReport(),
    isLoading: false,
    onRefresh: () => {},
    isDark: true,
    ...props,
  };

  return withLang(lang, () =>
    renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(RideabilityCard, resolved),
      ),
    ),
  );
}

function makeI18nValue(lang: SupportedLang): I18nContextValue {
  const locale = LANG_LOCALES[lang];
  return {
    lang,
    locale,
    setLang: () => {},
    t: (key, vars) => translate(lang, key, vars),
    formatNumber: (num, options) => num.toLocaleString(locale, options),
    getMonthShort: (monthIdx) => MONTH_LABELS[lang][monthIdx] ?? '',
    localizeCorridor: (id) => localizeCorridorForLang(lang, id),
    localizeCommune: (commune) => localizeCommuneForLang(lang, commune),
    localizeDayShort: (dayKey) => localizeDayShortForLang(lang, dayKey),
    localizeMonthFull: (monthIdx) => localizeMonthFullForLang(lang, monthIdx),
    localizeGearTip: (tip) => localizeGearTipForLang(lang, tip),
    localizeWeatherCondition: (condition) =>
      localizeWeatherConditionForLang(lang, condition),
    localizeMomentum: (status) => localizeMomentumForLang(lang, status),
  };
}

/**
 * Invokes RideabilityCard directly with a minimal React 19 useContext dispatcher
 * so button onClick handlers can be exercised without a browser DOM dependency.
 */
function renderCardElementTree(
  props: RideabilityCardProps,
  lang: SupportedLang = DEFAULT_LANG,
): React.ReactNode {
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
        H: unknown;
      };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const ctxValue = makeI18nValue(lang);
  const prevDispatcher = internals.H;
  internals.H = {
    useContext: () => ctxValue,
  };
  try {
    return RideabilityCard(props) as React.ReactNode;
  } finally {
    internals.H = prevDispatcher;
  }
}

function findElementsByType(
  node: React.ReactNode,
  targetType: string,
  acc: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return acc;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      findElementsByType(child, targetType, acc);
    }
    return acc;
  }
  if (React.isValidElement(node)) {
    if (node.type === targetType) {
      acc.push(node as React.ReactElement<Record<string, unknown>>);
    }
    const props = node.props as { children?: React.ReactNode };
    if (props && props.children !== undefined) {
      findElementsByType(props.children, targetType, acc);
    }
  }
  return acc;
}

function expectedBrusselsDate(iso: string, lang: SupportedLang): string {
  const locale = lang === 'fr' ? 'fr-BE' : lang === 'nl' ? 'nl-BE' : 'en-GB';
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Brussels',
  }).format(new Date(iso));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('RideabilityCard unit & accessibility tests', () => {
  describe('null, loading, and unavailable fallback states', () => {
    it('renders an accessible loading status skeleton when weather is null and isLoading is true', () => {
      const html = renderCard({ weather: null, isLoading: true, isDark: true });

      assert.match(html, /Brussels Smart Rideability/);
      assert.match(
        html,
        /role="status"[^>]*aria-label="Loading live Brussels weather from Open-Meteo…"/,
      );
      assert.match(html, /animate-pulse/);
      assert.match(html, /animate-spin/);
      assert.match(html, /type="button"/);
      assert.match(html, /aria-label="Refresh Live Weather"/);
      assert.match(html, /title="Refresh Live Weather"/);
      assert.match(html, /Retry Live Sync/);
      assert.match(html, /from-blue-950\/45/);
      assert.doesNotMatch(html, /Open-Meteo live weather temporarily unavailable/);
    });

    it('renders the unavailable fallback state when weather is null and isLoading is false', () => {
      const html = renderCard({ weather: null, isLoading: false, isDark: false });

      assert.match(
        html,
        /<h2[^>]*>Open-Meteo live weather temporarily unavailable<\/h2>/,
      );
      assert.match(html, /Source: Open-Meteo · As of —/);
      assert.match(html, /from-blue-50/);
      assert.doesNotMatch(html, /role="status"/);
      assert.doesNotMatch(html, /animate-pulse/);
      assert.doesNotMatch(html, /animate-spin/);
    });

    it('invokes onRefresh from the refresh button in loading, unavailable, and loaded states', () => {
      const cases: Array<{ label: string; weather: BrusselsWeatherReport | null; isLoading: boolean }> = [
        { label: 'loading', weather: null, isLoading: true },
        { label: 'unavailable', weather: null, isLoading: false },
        { label: 'loaded', weather: makeWeatherReport(), isLoading: false },
      ];

      for (const c of cases) {
        let calls = 0;
        const tree = renderCardElementTree({
          weather: c.weather,
          isLoading: c.isLoading,
          isDark: true,
          onRefresh: () => {
            calls += 1;
          },
        });
        const buttons = findElementsByType(tree, 'button');
        assert.equal(buttons.length, 1, `expected 1 button in ${c.label} state`);
        assert.equal(buttons[0].props.type, 'button');
        assert.equal(buttons[0].props['aria-label'], 'Refresh Live Weather');
        const onClick = buttons[0].props.onClick as () => void;
        onClick();
        assert.equal(calls, 1, `onRefresh must fire in ${c.label} state`);
      }
    });
  });

  describe('rideability score clamping, SVG gauge geometry, and tier styles', () => {
    const circumference = 2 * Math.PI * 34;

    it('clamps scores to [0, 100], rounds decimals, and computes exact stroke-dashoffset', () => {
      const cases: Array<{ input: number; expectedScore: number }> = [
        { input: 0, expectedScore: 0 },
        { input: -25, expectedScore: 0 },
        { input: 74.6, expectedScore: 75 },
        { input: 100, expectedScore: 100 },
        { input: 140, expectedScore: 100 },
      ];

      for (const c of cases) {
        const html = renderCard({
          weather: makeWeatherReport({ rideabilityScore: c.input }),
        });
        assert.match(
          html,
          new RegExp(`aria-label="Rideability: ${c.expectedScore}\\/100 \\(Optimal\\)"`),
        );
        const offsetMatch = html.match(/stroke-dashoffset="([^"]+)"/);
        assert.ok(offsetMatch, 'gauge circle must render stroke-dashoffset');
        const expectedOffset = circumference * (1 - c.expectedScore / 100);
        assert.ok(
          Math.abs(Number(offsetMatch[1]) - expectedOffset) < 1e-6,
          `score ${c.input}: expected dashoffset ${expectedOffset}, got ${offsetMatch[1]}`,
        );

        const dashArrayMatch = html.match(/stroke-dasharray="([^"]+)"/);
        assert.ok(dashArrayMatch, 'gauge circle must render stroke-dasharray');
        assert.ok(Math.abs(Number(dashArrayMatch[1]) - circumference) < 1e-6);
      }
    });

    it('applies distinct colors and labels for all four rideability tiers', () => {
      const tiers: Array<{
        tier: RideabilityTier;
        stroke: string;
        label: string;
        badgeClass: string;
      }> = [
        { tier: 'Optimal', stroke: '#047857', label: 'Optimal', badgeClass: 'bg-emerald-100' },
        { tier: 'Good', stroke: '#0284c7', label: 'Good', badgeClass: 'bg-sky-100' },
        { tier: 'Breezy/Damp', stroke: '#d97706', label: 'Breezy / Damp', badgeClass: 'bg-amber-100' },
        { tier: 'Challenging', stroke: '#e11d48', label: 'Challenging', badgeClass: 'bg-rose-100' },
      ];

      for (const t of tiers) {
        const html = renderCard({
          weather: makeWeatherReport({ rideabilityTier: t.tier, rideabilityScore: 60 }),
        });
        assert.ok(html.includes(`stroke="${t.stroke}"`), `tier ${t.tier} stroke`);
        assert.ok(html.includes(t.badgeClass), `tier ${t.tier} badge class`);
        assert.ok(
          html.includes(`aria-label="Rideability: 60/100 (${t.label})"`),
          `tier ${t.tier} gauge aria-label`,
        );
      }
    });
  });

  describe('zero values, formatting, dark/light mode, and provenance', () => {
    it('formats zero temperature, wind, humidity cleanly and hides gusts suffix when windGusts is 0', () => {
      const html = renderCard({
        weather: makeWeatherReport({
          temperature: 0,
          windSpeed: 0,
          windGusts: 0,
          humidity: 0,
          impactPct: '0%',
        }),
        isDark: false,
      });

      assert.match(html, /Brussels — 0°C/);
      assert.match(html, /<strong>0 km\/h<\/strong>/);
      assert.match(html, /<strong>0%<\/strong>/);
      assert.match(html, />0%<\/p>/);
      assert.doesNotMatch(html, /\(gusts /);
      assert.match(html, /from-blue-50/);
    });

    it('renders negative temperatures, positive wind gusts, and loading spinner when refreshing with data', () => {
      const html = renderCard({
        weather: makeWeatherReport({
          temperature: -5,
          windSpeed: 22,
          windGusts: 38,
        }),
        isLoading: true,
        isDark: true,
      });

      assert.match(html, /Brussels — -5°C/);
      assert.match(html, /<strong>22 km\/h<\/strong> \(gusts 38\)/);
      assert.match(html, /animate-spin/);
      assert.match(html, /from-blue-950\/45/);
    });

    it('renders provenance badges and timestamp fallbacks for live, cache, stale-cache, and fallback sources', () => {
      const validIso = '2026-09-15T08:30:00.000Z';
      const formatted = expectedBrusselsDate(validIso, 'en');

      const liveHtml = renderCard({
        weather: makeWeatherReport({ source: 'live', stale: false, updatedAt: validIso }),
      });
      assert.match(liveHtml, />Live<\/span>/);
      assert.ok(liveHtml.includes(`Live · Source: Open-Meteo · As of ${formatted}`));
      assert.match(liveHtml, /bg-slate-200/);

      const cacheHtml = renderCard({
        weather: makeWeatherReport({ source: 'cache', stale: false, updatedAt: validIso }),
      });
      assert.match(cacheHtml, />Cached<\/span>/);
      assert.ok(cacheHtml.includes(`Cached · Source: Open-Meteo · As of ${formatted}`));

      const staleHtml = renderCard({
        weather: makeWeatherReport({ source: 'stale-cache', stale: true, updatedAt: 'not-a-date' }),
      });
      assert.match(staleHtml, />Stale Cache<\/span>/);
      assert.ok(staleHtml.includes('bg-amber-100'));
      assert.ok(staleHtml.includes('Stale Cache · Source: Open-Meteo · As of not-a-date'));

      const fallbackHtml = renderCard({
        weather: makeWeatherReport({ source: 'fallback', stale: true, updatedAt: '' }),
      });
      assert.match(fallbackHtml, />Offline Fallback<\/span>/);
      assert.ok(
        fallbackHtml.includes(
          'Simulated offline seasonal estimate — Open-Meteo unreachable · —',
        ),
      );
    });
  });

  describe('best 2-hour ride window', () => {
    it('renders same-day window details and tier badge without Tomorrow prefix', () => {
      const html = renderCard({
        weather: makeWeatherReport({
          updatedAt: '2026-09-15T08:30:00.000Z',
          bestRideWindow: {
            startTime: '2026-09-15T14:00',
            endTime: '2026-09-15T16:00',
            startLabel: '14:00',
            endLabel: '16:00',
            score: 81,
            tier: 'Good',
            avgTemperature: 20,
            maxPrecipitationProbability: 5,
            maxWindGusts: 19,
            summary: 'Pleasant afternoon',
          },
        }),
      });

      assert.match(html, /14:00–16:00/);
      assert.match(html, /20°C · 5% rain · 19 km\/h/);
      assert.match(html, />81\/100<\/span>/);
      assert.match(html, /bg-sky-100/);
      assert.doesNotMatch(html, /Tomorrow 14:00/);
    });

    it('prepends Tomorrow when bestRideWindow starts on a later date than updatedAt', () => {
      const html = renderCard({
        weather: makeWeatherReport({
          updatedAt: '2026-09-15T22:00:00.000Z',
          bestRideWindow: {
            startTime: '2026-09-16T07:00',
            endTime: '2026-09-16T09:00',
            startLabel: '07:00',
            endLabel: '09:00',
            score: 90,
            tier: 'Optimal',
            avgTemperature: 16,
            maxPrecipitationProbability: 0,
            maxWindGusts: 12,
            summary: 'Calm morning',
          },
        }),
      });

      assert.match(html, /Tomorrow 07:00–09:00/);
    });

    it('renders unavailable message and omits score pill when bestRideWindow is null', () => {
      const html = renderCard({
        weather: makeWeatherReport({ bestRideWindow: null }),
      });

      assert.match(html, /Hourly window forecast unavailable/);
      assert.doesNotMatch(html, />92\/100<\/span>/);
    });
  });

  describe('hourly sparkline and gear tips', () => {
    it('omits sparkline when hourly forecast has 0 or 1 points', () => {
      const emptyHtml = renderCard({ weather: makeWeatherReport({ hourly: [] }) });
      assert.doesNotMatch(emptyHtml, /24h Rain % &amp; Wind Gusts/);

      const singleHtml = renderCard({
        weather: makeWeatherReport({ hourly: [makeHourlyPoint()] }),
      });
      assert.doesNotMatch(singleHtml, /24h Rain % &amp; Wind Gusts/);
    });

    it('caps sparkline at 24 points, highlights best window, clamps rain %, and summarizes maxima in aria-label', () => {
      const series = makeHourlySeries(30, 8).map((pt, idx) =>
        idx === 0
          ? { ...pt, precipitationProbability: -10, windGusts: 80 }
          : idx === 1
            ? { ...pt, precipitationProbability: 125, windGusts: 30 }
            : pt,
      );
      const html = renderCard({
        weather: makeWeatherReport({
          hourly: series,
          bestRideWindow: {
            startTime: series[2].time,
            endTime: series[4].time,
            startLabel: '10:00',
            endLabel: '12:00',
            score: 85,
            tier: 'Optimal',
            avgTemperature: 18,
            maxPrecipitationProbability: 20,
            maxWindGusts: 25,
            summary: 'Good window',
          },
        }),
      });

      // Accessible sparkline SVG with title & dynamic clamped maxima aria-label
      assert.match(
        html,
        /<svg[^>]*role="img"[^>]*aria-label="24h Rain % &amp; Wind Gusts: 100% max rain, 80 km\/h max gusts"/,
      );
      assert.match(html, /<title>24h Rain % &amp; Wind Gusts<\/title>/);

      // Extract sparkline SVG section
      const sparkMatch = html.match(/<svg[^>]*viewBox="0 0 260 52"[\s\S]*?<\/svg>/);
      assert.ok(sparkMatch, 'sparkline svg must render');
      const sparkSvg = sparkMatch[0];

      // 1 highlight rect + 24 capped rain bar rects = 25 <rect> elements
      const rects = sparkSvg.match(/<rect\b[^>]*>/g) ?? [];
      assert.equal(rects.length, 25);
      // Rain bar clamping: negative -> min height 1.5, >100 -> max height chartH - 6 = 46
      assert.ok(rects.some((r) => r.includes('height="1.5"')));
      assert.ok(rects.some((r) => r.includes('height="46"')));
      // Highlight rect uses translucent emerald fill
      assert.ok(rects[0].includes('rgba(16,185,129,'));

      // Polyline has exactly 24 points
      const polylineMatch = sparkSvg.match(/points="([^"]+)"/);
      assert.ok(polylineMatch);
      assert.equal(polylineMatch[1].trim().split(/\s+/).length, 24);
      // Peak gust of 80 should reach top margin y=4.0
      assert.ok(polylineMatch[1].startsWith('0.0,4.0 '));
    });

    it('extracts hour labels for non-ISO time strings without crashing and renders empty-window sparkline cleanly', () => {
      const hourly = [
        makeHourlyPoint({ time: '09:30 CET', precipitationProbability: 0, windGusts: 15 }),
        makeHourlyPoint({ time: '12:00 CET', precipitationProbability: 40, windGusts: 20 }),
        makeHourlyPoint({ time: '15:00 CET', precipitationProbability: 10, windGusts: 10 }),
      ];
      const html = renderCard({
        weather: makeWeatherReport({ hourly, bestRideWindow: null }),
      });

      assert.match(html, />09:30<\/span>/);
      assert.match(html, />12:00<\/span>/);
      assert.match(html, />15:00<\/span>/);
      const sparkMatch = html.match(/<svg[^>]*viewBox="0 0 260 52"[\s\S]*?<\/svg>/);
      assert.ok(sparkMatch);
      // No highlight rect when bestRideWindow is null
      assert.equal((sparkMatch[0].match(/<rect\b[^>]*>/g) ?? []).length, 3);
    });

    it('omits gear tips list when empty and caps rendered tips at 3 items', () => {
      const noTipsHtml = renderCard({
        weather: makeWeatherReport({ gearTips: [] }),
      });
      assert.doesNotMatch(noTipsHtml, /Cyclist Gear Tips/);
      assert.doesNotMatch(noTipsHtml, /<ul\b/);

      const fiveTipsHtml = renderCard({
        weather: makeWeatherReport({
          gearTips: ['Tip 1', 'Tip 2', 'Tip 3', 'Tip 4', 'Tip 5'],
        }),
      });
      assert.match(fiveTipsHtml, /Cyclist Gear Tips/);
      const listItems = fiveTipsHtml.match(/<li\b/g) ?? [];
      assert.equal(listItems.length, 3);
      assert.match(fiveTipsHtml, /Tip 3/);
      assert.doesNotMatch(fiveTipsHtml, /Tip 4/);
    });
  });

  describe('i18n localization (FR & NL)', () => {
    it('localizes labels, city, condition, gear tips, and provenance timestamp in French and Dutch', () => {
      const iso = '2026-09-15T08:30:00.000Z';
      const rainTip = 'Pack a waterproof rain shell for wet cobbles.';

      const frHtml = renderCard(
        {
          weather: makeWeatherReport({
            condition: 'Rainy / Wet Tracks',
            rideabilityTier: 'Breezy/Damp',
            gearTips: [rainTip],
            updatedAt: iso,
          }),
        },
        'fr',
      );
      assert.match(frHtml, /Indice Cyclabilité Bruxelles/);
      assert.match(frHtml, /Bruxelles — 18°C/);
      assert.match(frHtml, /Venteux \/ Humide/);
      assert.match(frHtml, /Pluie \/ Chaussée humide/);
      assert.match(frHtml, /veste imperméable/);
      assert.ok(frHtml.includes(escapeHtml(expectedBrusselsDate(iso, 'fr'))));

      const nlHtml = renderCard(
        {
          weather: makeWeatherReport({
            condition: 'Sunny & Clear',
            rideabilityTier: 'Optimal',
            gearTips: [rainTip],
            updatedAt: iso,
          }),
        },
        'nl',
      );
      assert.match(nlHtml, /Brussel Fietsbaarheid/);
      assert.match(nlHtml, /Brussel — 18°C/);
      assert.match(nlHtml, /Optimaal/);
      assert.match(nlHtml, /Zonnig &amp; Helder/);
      assert.match(nlHtml, /waterdicht regenjack/);
      assert.ok(nlHtml.includes(escapeHtml(expectedBrusselsDate(iso, 'nl'))));
    });
  });

  describe('accessibility and keyboard semantics', () => {
    it('enforces accessible roles, hidden decorative SVGs, native button semantics, and no tabindex traps', () => {
      const html = renderCard({
        weather: makeWeatherReport(),
        isLoading: false,
      });

      // Gauge wrapper is role="img" while inner gauge SVG is aria-hidden="true"
      assert.match(html, /role="img"[^>]*aria-label="Rideability: 88\/100 \(Optimal\)"/);
      assert.match(html, /<svg viewBox="0 0 84 84"[^>]*aria-hidden="true"/);

      // Every button is a native type="button" with an accessible name
      const buttons = html.match(/<button\b[^>]*>/g) ?? [];
      assert.equal(buttons.length, 1);
      for (const btn of buttons) {
        assert.match(btn, /type="button"/);
        assert.match(btn, /aria-label="[^"]+"/);
      }

      // No positive tabindex or click handlers on non-interactive tags
      assert.doesNotMatch(html, /tabindex="[1-9]/i);
      assert.doesNotMatch(html, /<(div|span)\b[^>]*role="button"/i);

      // Headings use semantic h2 cleanly (no skipped levels)
      assert.equal((html.match(/<h2\b/g) ?? []).length, 1);
      assert.doesNotMatch(html, /<h[3-6]\b/);

      // All Lucide icons are aria-hidden="true"
      const lucideSvgs = html.match(/<svg[^>]*class="lucide[^"]*"[^>]*>/g) ?? [];
      assert.ok(lucideSvgs.length >= 5, 'expected decorative lucide icons');
      for (const svg of lucideSvgs) {
        assert.match(svg, /aria-hidden="true"/);
      }
    });
  });
});
