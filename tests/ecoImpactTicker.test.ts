import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  EcoImpactTicker,
  type EcoImpactTickerProps,
} from '../src/components/EcoImpactTicker';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import type {
  CorridorId,
  CorridorIntelligenceReport,
  CorridorRollup,
  EcologicalImpact,
  StationMomentum,
  SurgeStatus,
} from '../src/types';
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

function makeEcoImpact(overrides: Partial<EcologicalImpact> = {}): EcologicalImpact {
  return {
    totalPassages: 1000,
    avgTripKm: 4.2,
    co2GramsPerKm: 171,
    estimatedKmCycled: 4200,
    co2AvoidedKg: 718.2,
    co2AvoidedTonnes: 0.718,
    carCommutesAvoided: 650,
    ...overrides,
  };
}

function makeTopStation(
  stationId: string,
  corridor: CorridorId,
): StationMomentum {
  return {
    stationId,
    shortLabel: stationId,
    corridor,
    district: 'Brussels',
    liveDayCount: 1500,
    liveHourCount: 180,
    baselineDayCount: 1200,
    baselineHourCount: 150,
    dayDeltaPct: 25,
    hourDeltaPct: 20,
    compositeDeltaPct: 23,
    status: 'surge',
    observedAt: '2026-09-15T08:30:00Z',
  };
}

function makeCorridor(
  overrides: Partial<CorridorRollup> & { corridor: CorridorId },
): CorridorRollup {
  const { corridor, ...rest } = overrides;
  return {
    corridor,
    name: corridor,
    description: `${corridor} corridor`,
    color: '#10b981',
    stationCount: 3,
    activeStationCount: 3,
    totalDayCount: 4500,
    totalHourCount: 420,
    baselineDayCount: 4000,
    deltaPct: 12,
    status: 'elevated',
    avgSpeedKmh: 18.5,
    ecoImpact: makeEcoImpact(),
    topStation: makeTopStation(`ST_${corridor.toUpperCase()}`, corridor),
    stations: [],
    ...rest,
  };
}

function makeReport(
  overrides: Partial<CorridorIntelligenceReport> = {},
): CorridorIntelligenceReport {
  return {
    generatedAt: '2026-09-15T08:30:00Z',
    seasonalFactor: 1.0,
    networkTotals: {
      dayCount: 25000,
      hourCount: 2300,
      baselineDayCount: 22000,
      deltaPct: 14,
      status: 'elevated',
      activeStations: 16,
      totalStations: 18,
    },
    ecoImpact: makeEcoImpact(),
    corridors: [
      makeCorridor({
        corridor: 'eu-quarter',
        color: '#10b981',
        totalDayCount: 6200,
        deltaPct: 28,
        status: 'surge',
      }),
      makeCorridor({
        corridor: 'canal-axis',
        color: '#0ea5e9',
        totalDayCount: 5100,
        deltaPct: 15,
        status: 'elevated',
      }),
      makeCorridor({
        corridor: 'pentagon',
        color: '#3b82f6',
        totalDayCount: 4800,
        deltaPct: 0,
        status: 'normal',
      }),
      makeCorridor({
        corridor: 'ixelles-ulb',
        color: '#64748b',
        totalDayCount: 2100,
        deltaPct: -18,
        status: 'quiet',
      }),
    ],
    stations: [],
    topMovers: [],
    ...overrides,
  };
}

function withWindow<T>(
  mockWindow: Record<string, unknown>,
  fn: () => T,
): T {
  const globalObj = globalThis as unknown as { window?: unknown };
  const prevWindow = globalObj.window;
  const hadWindow = Object.prototype.hasOwnProperty.call(globalObj, 'window');
  globalObj.window = mockWindow;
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

function withLang<T>(lang: SupportedLang, fn: () => T): T {
  return withWindow(
    {
      location: {
        search: `?lang=${lang}`,
        href: `https://fb.netdev.be/?lang=${lang}`,
      },
      localStorage: {
        getItem: () => null,
        setItem: () => {},
      },
    },
    fn,
  );
}

function renderTicker(
  props: Partial<EcoImpactTickerProps> = {},
  lang: SupportedLang = DEFAULT_LANG,
): string {
  const resolved: EcoImpactTickerProps = {
    report: makeReport(),
    isDark: true,
    ...props,
  };

  return withLang(lang, () =>
    renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(EcoImpactTicker, resolved),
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
 * Invokes EcoImpactTicker directly with a minimal React 19 useContext dispatcher
 * so button onClick handlers can be tested without a browser DOM dependency.
 */
function renderTickerElementTree(
  props: EcoImpactTickerProps,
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
    useMemo: <T,>(factory: () => T) => factory(),
  };
  try {
    return EcoImpactTicker(props) as React.ReactNode;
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

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('EcoImpactTicker unit & accessibility tests', () => {
  describe('loading and unavailable fallback states (hasLiveData = false)', () => {
    it('renders loading subtitle and aria-hidden skeletons when hasLiveData is false and isLoading is true', () => {
      const html = renderTicker({ hasLiveData: false, isLoading: true, isDark: true });

      assert.match(
        html,
        /<section[^>]*aria-label="Brussels Live Ecological Impact &amp; Corridor Pulse"/,
      );
      assert.match(
        html,
        /<h2[^>]*>Brussels Live Ecological Impact &amp; Corridor Pulse<\/h2>/,
      );
      assert.match(html, /Loading live Brussels Mobility counter feed…/);
      assert.match(html, /animate-pulse"[^>]*aria-hidden="true"/);
      assert.match(html, /from-emerald-950\/35/);
      assert.doesNotMatch(html, /Estimated km Cycled/);
      assert.doesNotMatch(html, /<button\b/);
      assert.doesNotMatch(html, /Modeled at 4\.2 km\/trip/);
    });

    it('renders unavailable message without skeletons when hasLiveData is false and isLoading is false', () => {
      const html = renderTicker({ hasLiveData: false, isLoading: false, isDark: false });

      assert.match(
        html,
        /Unavailable — live Brussels Mobility counter feed unreachable/,
      );
      assert.match(html, /from-emerald-50\/90/);
      assert.doesNotMatch(html, /animate-pulse/);
      assert.doesNotMatch(html, /Estimated km Cycled/);
      assert.doesNotMatch(html, /<button\b/);
    });
  });

  describe('ecological impact KPI formatting & boundary values', () => {
    it('renders zero values cleanly across all KPI tiles and network subtitle', () => {
      const zeroReport = makeReport({
        networkTotals: {
          dayCount: 0,
          hourCount: 0,
          baselineDayCount: 0,
          deltaPct: 0,
          status: 'quiet',
          activeStations: 0,
          totalStations: 0,
        },
        ecoImpact: makeEcoImpact({
          totalPassages: 0,
          estimatedKmCycled: 0,
          co2AvoidedKg: 0,
          co2AvoidedTonnes: 0,
          carCommutesAvoided: 0,
        }),
        corridors: [],
      });

      const html = renderTicker({ report: zeroReport, isDark: false });
      assert.match(html, /Today across 0\/0 active totems/);
      assert.match(html, />0\s*<span[^>]*>km<\/span>/);
      assert.match(html, />0 kg<\/p>/);
      assert.match(html, />0<\/p>/);
      assert.match(html, /from-emerald-50\/90/);
      assert.match(html, /role="status"[^>]*>Unavailable — live Brussels Mobility counter feed unreachable/);
      assert.doesNotMatch(html, /<button\b/);
    });

    it('sanitizes non-finite corridor counts/deltas and disables unactionable corridor chips', () => {
      const corruptReport = makeReport({
        corridors: [
          makeCorridor({
            corridor: 'eu-quarter',
            totalDayCount: Number.NaN,
            deltaPct: Number.POSITIVE_INFINITY,
            topStation: null,
          }),
        ],
      });
      const html = renderTicker({ report: corruptReport, onSelectStation: () => {} });
      assert.doesNotMatch(html, /NaN|Infinity/);
      assert.match(html, /0 bikes \(0% vs baseline\)/);
      assert.match(html, /<button[^>]*disabled=""/);
    });

    it('switches CO₂ display cleanly from kg to tonnes at the 1000 kg boundary', () => {
      const belowHtml = renderTicker({
        report: makeReport({
          ecoImpact: makeEcoImpact({
            co2AvoidedKg: 999.4,
            co2AvoidedTonnes: 0.999,
            estimatedKmCycled: 420.6,
          }),
        }),
      });
      assert.match(belowHtml, />999 kg<\/p>/);
      assert.match(belowHtml, />421\s*<span[^>]*>km<\/span>/);

      const justBelowHtml = renderTicker({
        report: makeReport({
          ecoImpact: makeEcoImpact({
            co2AvoidedKg: 999.5,
            co2AvoidedTonnes: 1,
          }),
        }),
      });
      assert.match(justBelowHtml, />1,000 kg<\/p>/);

      const exactThresholdHtml = renderTicker({
        report: makeReport({
          ecoImpact: makeEcoImpact({
            co2AvoidedKg: 1000,
            co2AvoidedTonnes: 1,
          }),
        }),
      });
      assert.match(exactThresholdHtml, />1 t<\/p>/);

      const multiTonnesHtml = renderTicker({
        report: makeReport({
          ecoImpact: makeEcoImpact({
            co2AvoidedKg: 12345.6,
            co2AvoidedTonnes: 12.346,
          }),
        }),
      });
      assert.match(multiTonnesHtml, />12\.35 t<\/p>/);
    });
  });

  describe('corridor sorting, capping, immutability, and momentum badges', () => {
    it('sorts corridors by status rank then totalDayCount, caps at 6, and does not mutate input', () => {
      const corridors: CorridorRollup[] = [
        makeCorridor({ corridor: 'ixelles-ulb', status: 'quiet', totalDayCount: 900 }),
        makeCorridor({ corridor: 'pentagon', status: 'normal', totalDayCount: 3000 }),
        makeCorridor({ corridor: 'woluwe-east', status: 'elevated', totalDayCount: 4000 }),
        makeCorridor({ corridor: 'sonian-forest', status: 'surge', totalDayCount: 5000 }),
        makeCorridor({ corridor: 'eu-quarter', status: 'surge', totalDayCount: 8000 }),
        makeCorridor({ corridor: 'canal-axis', status: 'elevated', totalDayCount: 6000 }),
        // 7th corridor (lowest rank/volume) should be excluded by slice(0, 6)
        makeCorridor({ corridor: 'quiet-extra' as CorridorId, name: 'Extra', status: 'quiet', totalDayCount: 100 }),
      ];
      const originalOrder = corridors.map((c) => c.corridor);

      const html = renderTicker({ report: makeReport({ corridors }) });
      // Input array must remain untouched
      assert.deepEqual(corridors.map((c) => c.corridor), originalOrder);

      const buttonTitles = [...html.matchAll(/<button[^>]*title="([^"]+)"/g)].map(
        (m) => m[1],
      );
      assert.equal(buttonTitles.length, 6);
      assert.ok(buttonTitles[0].startsWith('European Quarter:'));
      assert.ok(buttonTitles[1].startsWith('Sonian Forest &amp; South Greenbelt:'));
      assert.ok(buttonTitles[2].startsWith('Canal Axis:'));
      assert.ok(buttonTitles[3].startsWith('Woluwe &amp; East:'));
      assert.ok(buttonTitles[4].startsWith('Pentagon &amp; Inner Ring:'));
      assert.ok(buttonTitles[5].startsWith('Ixelles &amp; ULB / VUB:'));
    });

    it('renders distinct status colors, Flame icons only for surge/elevated, and accurate delta signs', () => {
      const html = renderTicker({ report: makeReport() });

      // Status color classes
      assert.match(html, /bg-rose-100/);
      assert.match(html, /bg-emerald-100/);
      assert.match(html, /bg-blue-100/);
      assert.match(html, /bg-slate-200/);

      // Signed deltas: +28% (positive), +15% (positive), 0% (zero), -18% (negative)
      assert.match(html, /SURGE \+28%/);
      assert.match(html, /ELEVATED \+15%/);
      assert.match(html, /STEADY 0%/);
      assert.match(html, /QUIET -18%/);
      assert.doesNotMatch(html, /STEADY \+0%/);

      // Flame icon rendered strictly for surge and elevated (2 of 4 corridors)
      const flameIcons = html.match(/lucide-flame/g) ?? [];
      assert.equal(flameIcons.length, 2);

      // Button title includes formatted count, signed delta, and baseline label
      assert.match(html, /title="European Quarter: 6,200 bikes \(\+28% vs baseline\)"/);
      assert.match(html, /title="Ixelles &amp; ULB \/ VUB: 2,100 bikes \(-18% vs baseline\)"/);
    });
  });

  describe('provenance footer and dataSource mapping', () => {
    it('maps live, cache, stale-cache, fallback, and unknown sources and formats observedAt fallback', () => {
      const cases: Array<{ source: string; observedAt: string | null; expectedLabel: string; expectedTime: string }> = [
        { source: 'live', observedAt: '2026-09-15 10:30', expectedLabel: 'Live', expectedTime: '2026-09-15 10:30' },
        { source: 'cache', observedAt: '2026-09-15 10:00', expectedLabel: 'Cached', expectedTime: '2026-09-15 10:00' },
        { source: 'stale-cache', observedAt: null, expectedLabel: 'Stale Cache', expectedTime: '—' },
        { source: 'fallback', observedAt: '', expectedLabel: 'Offline Fallback', expectedTime: '—' },
        { source: 'unexpected-source', observedAt: 'now', expectedLabel: 'Live', expectedTime: 'now' },
      ];

      for (const c of cases) {
        const html = renderTicker({
          dataSource: c.source,
          observedAt: c.observedAt,
        });
        assert.ok(
          html.includes(
            `Source: Brussels Mobility API (${c.expectedLabel}) · As of ${c.expectedTime}`,
          ),
          `source ${c.source} provenance mismatch`,
        );
        assert.ok(html.includes('Modeled at 4.2 km/trip · 171 g CO₂/km'));
      }
    });
  });

  describe('interactive callbacks and analytics tracking', () => {
    it('omits Share button when onOpenShare is not provided', () => {
      const html = renderTicker({ onOpenShare: undefined });
      assert.doesNotMatch(html, /Share Impact Card/);
    });

    it('invokes analytics tracking and onOpenShare on Share CTA click, and survives tracking errors', () => {
      const tracked: Array<{ name: string; params: Record<string, unknown> }> = [];
      let shareCalls = 0;

      withWindow(
        {
          ndTrack: (name: string, params: Record<string, unknown>) => {
            tracked.push({ name, params });
          },
        },
        () => {
          const tree = renderTickerElementTree({
            report: makeReport(),
            isDark: true,
            onOpenShare: () => {
              shareCalls += 1;
            },
          });
          const buttons = findElementsByType(tree, 'button');
          assert.equal(buttons[0].props.type, 'button');
          (buttons[0].props.onClick as () => void)();
        },
      );

      assert.equal(shareCalls, 1);
      assert.deepEqual(tracked, [
        {
          name: 'cta_click',
          params: { cta_id: 'eco_share_card', tab_name: 'dashboard' },
        },
      ]);

      // Must still call onOpenShare if ndTrack throws
      let resilientShareCalls = 0;
      withWindow(
        {
          ndTrack: () => {
            throw new Error('analytics blocked');
          },
        },
        () => {
          const tree = renderTickerElementTree({
            report: makeReport(),
            isDark: true,
            onOpenShare: () => {
              resilientShareCalls += 1;
            },
          });
          const buttons = findElementsByType(tree, 'button');
          (buttons[0].props.onClick as () => void)();
        },
      );
      assert.equal(resilientShareCalls, 1);
    });

    it('calls onSelectStation only when a corridor has a topStation and tolerates omitted handler', () => {
      const selected: string[] = [];
      const report = makeReport({
        corridors: [
          makeCorridor({
            corridor: 'eu-quarter',
            status: 'surge',
            topStation: makeTopStation('CB1142', 'eu-quarter'),
          }),
          makeCorridor({
            corridor: 'pentagon',
            status: 'normal',
            topStation: null,
          }),
        ],
      });

      const tree = renderTickerElementTree({
        report,
        isDark: true,
        onSelectStation: (stationId) => selected.push(stationId),
      });
      const buttons = findElementsByType(tree, 'button');
      assert.equal(buttons.length, 2);

      (buttons[0].props.onClick as () => void)();
      (buttons[1].props.onClick as () => void)();
      assert.deepEqual(selected, ['CB1142']);

      // Without onSelectStation callback, clicking must not throw
      const noHandlerTree = renderTickerElementTree({ report, isDark: true });
      const noHandlerButtons = findElementsByType(noHandlerTree, 'button');
      assert.doesNotThrow(() => (noHandlerButtons[0].props.onClick as () => void)());
    });
  });

  describe('i18n localization (FR & NL)', () => {
    it('localizes section aria-label, headings, momentum badges, corridor names, CTA, and methodology in FR and NL', () => {
      const report = makeReport({
        ecoImpact: makeEcoImpact({ co2AvoidedKg: 1250, co2AvoidedTonnes: 1.25 }),
      });

      const frHtml = renderTicker(
        { report, dataSource: 'fallback', observedAt: '2026-09-15', onOpenShare: () => {} },
        'fr',
      );
      assert.match(
        frHtml,
        /aria-label="Impact écologique en direct &amp; Dynamique des corridors"/,
      );
      assert.match(frHtml, /Partager la carte/);
      assert.match(frHtml, /Quartier Européen/);
      assert.match(frHtml, /PIC \+28%/);
      assert.match(frHtml, /HAUSSE \+15%/);
      assert.match(frHtml, /STABLE 0%/);
      assert.match(frHtml, /CALME -18%/);
      assert.match(frHtml, /Secours hors ligne/);
      assert.match(frHtml, /Modélisé à 4,2 km\/trajet · 171 g CO₂\/km/);
      assert.match(frHtml, /1,25 t/);

      const nlHtml = renderTicker(
        { report, dataSource: 'fallback', observedAt: '2026-09-15', onOpenShare: () => {} },
        'nl',
      );
      assert.match(nlHtml, /aria-label="Live Ecologische Impact &amp; Corridortrends"/);
      assert.match(nlHtml, /Deel Impactkaart/);
      assert.match(nlHtml, /Europese Wijk/);
      assert.match(nlHtml, /PIEK \+28%/);
      assert.match(nlHtml, /STIJGING \+15%/);
      assert.match(nlHtml, /STABIEL 0%/);
      assert.match(nlHtml, /RUSTIG -18%/);
      assert.match(nlHtml, /Offline terugval/);
      assert.match(nlHtml, /Gemodelleerd op 4,2 km\/rit · 171 g CO₂\/km/);
      assert.match(nlHtml, /1,25 t/);
    });
  });

  describe('accessibility and keyboard semantics', () => {
    it('uses semantic section landmark, native buttons with touch targets, aria-hidden decorations, and no tabindex traps', () => {
      const html = renderTicker({
        report: makeReport(),
        onOpenShare: () => {},
        onSelectStation: () => {},
      });

      // Semantic section landmark matches h2 heading
      assert.match(
        html,
        /<section[^>]*aria-label="Brussels Live Ecological Impact &amp; Corridor Pulse"/,
      );
      assert.equal((html.match(/<h2\b/g) ?? []).length, 1);
      assert.doesNotMatch(html, /<h[3-6]\b/);

      // All buttons are native type="button" with >=32px min height touch target
      const buttons = html.match(/<button\b[^>]*>/g) ?? [];
      assert.equal(buttons.length, 5); // 1 Share + 4 Corridors
      for (const btn of buttons) {
        assert.match(btn, /type="button"/);
        assert.match(btn, /min-h-\[32px\]/);
      }

      // All Lucide icons carry aria-hidden="true"
      const lucideSvgs = html.match(/<svg[^>]*class="lucide[^"]*"[^>]*>/g) ?? [];
      assert.ok(lucideSvgs.length >= 6);
      for (const svg of lucideSvgs) {
        assert.match(svg, /aria-hidden="true"/);
      }

      // Corridor color dots carry aria-hidden="true"
      const colorDots = html.match(/<span[^>]*background-color:[^>]*>/g) ?? [];
      assert.equal(colorDots.length, 4);
      for (const dot of colorDots) {
        assert.match(dot, /aria-hidden="true"/);
      }

      // No positive tabindex or div/span button anti-patterns
      assert.doesNotMatch(html, /tabindex="[1-9]/i);
      assert.doesNotMatch(html, /<(div|span)\b[^>]*role="button"/i);
    });
  });
});
