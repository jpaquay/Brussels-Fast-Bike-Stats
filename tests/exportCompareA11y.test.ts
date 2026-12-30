import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

const { sanitizeCsvCell } = await import('../server.ts');

import {
  neutralizeCsvFormula,
  escapeCsvField,
  computeCorridorIntelligence,
  formatCorridorReportAsCsv,
} from '../src/services/corridorIntelligence';
import {
  StationDuelModal,
  buildCompareShareUrl,
  computeDuelSummary,
  mergeDualHistorySeries,
  parseCompareQueryParam,
  pickDefaultRivalStation,
  resolveLiveReading,
} from '../src/components/StationDuelModal';
import {
  AnalyticsTab,
  buildHistoricalSeriesCsv,
} from '../src/components/AnalyticsTab';
import {
  CounterDetails,
  buildStationHistoryCsv,
} from '../src/components/CounterDetails';
import { ShareSnapshotModal } from '../src/components/ShareSnapshotModal';
import { STATIONS } from '../src/data/stations';
import { I18nProvider } from '../src/i18n/useI18n';
import { translate } from '../src/i18n/translations';

function renderWithI18n(element: React.ReactElement): string {
  return renderToStaticMarkup(React.createElement(I18nProvider, null, element));
}

describe('Station comparison edge cases', () => {
  it('normalizes case/whitespace and deduplicates identical stations in buildCompareShareUrl', () => {
    const lowerUrl = buildCompareShareUrl(
      '  cb1142 ',
      'cb1101',
      'https://fb.netdev.be/hotspots?lang=nl',
    );
    const parsedLower = new URL(lowerUrl);
    assert.equal(parsedLower.searchParams.get('compare'), 'CB1142,CB1101');
    assert.equal(parsedLower.searchParams.get('lang'), 'nl');

    // Identical IDs (even with different casing) auto-pick a distinct rival.
    const sameUrl = buildCompareShareUrl(
      'cb1101',
      ' CB1101 ',
      'https://fb.netdev.be/hotspots',
    );
    const samePair = parseCompareQueryParam(new URL(sameUrl).search);
    assert.deepEqual(samePair, ['CB1101', pickDefaultRivalStation('CB1101')]);
    assert.notEqual(samePair?.[0], samePair?.[1]);

    // Non-string/prototype inputs safely fall back to canonical defaults.
    const badUrl = buildCompareShareUrl(
      '__proto__',
      'constructor',
      'https://fb.netdev.be/hotspots',
    );
    assert.equal(new URL(badUrl).searchParams.get('compare'), 'CB1142,CB1101');
  });

  it('rejects prototype keys and non-ISO dates in mergeDualHistorySeries', () => {
    const merged = mergeDualHistorySeries(
      {
        data: [
          { count_date: '__proto__', count: 500 },
          { count_date: 'constructor', count: 600 },
          { count_date: 'toString', count: 700 },
          { count_date: 'not-a-date', count: 800 },
          { count_date: '2026-7-1', count: 900 },
          { count_date: '  2026/08/15T09:00:00Z  ', count: 1200 },
        ],
      },
      {
        data: [
          { count_date: '2026-08-15', count: 1000 },
          { count_date: '2026-08-16', count: -45 },
          { count_date: '2026-08-16', count: Number.NaN },
        ],
      },
    );

    assert.deepEqual(merged, [
      { date: '08-15', fullDate: '2026-08-15', countA: 1200, countB: 1000, delta: 200 },
      { date: '08-16', fullDate: '2026-08-16', countA: 0, countB: 0, delta: 0 },
    ]);
  });

  it('computes finite, tie-safe duel summaries across zero/negative/non-finite readings', () => {
    const stationA = STATIONS[0];
    const stationB = STATIONS[1];
    const asOf = new Date('2026-09-15T12:00:00Z');

    const readingA = resolveLiveReading(stationA, {
      day_cnt: Number.NaN,
      hour_cnt: -10,
      year_cnt: Number.POSITIVE_INFINITY,
    });
    assert.equal(readingA.day_cnt, stationA.peakDayBikes);
    assert.equal(readingA.hour_cnt, 0);
    assert.equal(readingA.year_cnt, Math.round(stationA.peakDayBikes * 185));

    const summary = computeDuelSummary(
      stationA,
      stationB,
      { day_cnt: 0, hour_cnt: 50, year_cnt: 0 },
      { day_cnt: 0, hour_cnt: 0, year_cnt: 250 },
      asOf,
    );
    assert.equal(summary.day.winner, 'tie');
    assert.equal(summary.day.deltaPct, 0);
    assert.equal(summary.hour.winner, 'A');
    assert.equal(summary.hour.deltaPct, 100);
    assert.equal(summary.ytd.winner, 'B');
    assert.equal(summary.ytd.deltaPct, -100);
    assert.equal(Number.isFinite(summary.momentumPctA), true);
    assert.equal(Number.isFinite(summary.momentumPctB), true);
  });
});

describe('CSV export formula-injection escaping', () => {
  const formulaPayloads = [
    '=SUM(A1:A10)',
    '+cmd|calc',
    '-2+3',
    '@HYPERLINK("http://evil.example")',
    '\t=1+1',
    '\r=1+1',
    '\n=1+1',
    '\rpayload',
    '\npayload',
    '  =CMD()',
    '\u00a0=1+1',
    '\ufeff+1+1',
    '\u200b=1+1',
    '\u200c-1+1',
    '\u200d@evil',
    '\u2060=SUM(1,2)',
  ];

  it('neutralizes all leading formula & whitespace/zero-width triggers in neutralizeCsvFormula and escapeCsvField', () => {
    for (const payload of formulaPayloads) {
      const neutralized = neutralizeCsvFormula(payload);
      assert.ok(
        neutralized.startsWith("'"),
        `Expected neutralizeCsvFormula to prefix leading quote for ${JSON.stringify(payload)}, got ${JSON.stringify(neutralized)}`,
      );
      const escaped = escapeCsvField(payload);
      const unquoted = escaped.startsWith('"') && escaped.endsWith('"')
        ? escaped.slice(1, -1).replace(/""/g, '"')
        : escaped;
      assert.ok(
        unquoted.startsWith("'"),
        `Expected escapeCsvField to neutralize ${JSON.stringify(payload)}, got ${JSON.stringify(escaped)}`,
      );
    }

    assert.equal(escapeCsvField('Brussels, "EU"'), '"Brussels, ""EU"""');
    assert.equal(escapeCsvField('line1\nline2'), '"line1\nline2"');
    assert.equal(escapeCsvField(Number.NaN), '');
    assert.equal(escapeCsvField(null), '');
  });

  it('aligns server.ts sanitizeCsvCell formula escaping including leading CR/LF and zero-width chars', () => {
    for (const payload of formulaPayloads) {
      const cell = sanitizeCsvCell(payload);
      assert.ok(
        cell.startsWith(`"'`) && cell.endsWith('"'),
        `Expected sanitizeCsvCell to quote and neutralize ${JSON.stringify(payload)}, got ${JSON.stringify(cell)}`,
      );
    }

    // Normal multi-line text without leading formula trigger stays unprefixed (RFC-4180 quoted).
    assert.equal(sanitizeCsvCell('line1\r\nline2'), '"line1\nline2"');
    assert.equal(sanitizeCsvCell('Rue de la Loi'), 'Rue de la Loi');
  });

  it('protects station, historical series, and corridor CSV exporters against formula payloads', () => {
    const evilStation = {
      ...STATIONS[0],
      shortLabel: '\u200b=CMD|calc',
      commune: '\n+SUM(1,2)',
    };
    const stationCsv = buildStationHistoryCsv(evilStation, [
      { date: '08-15', fullDate: '2026-08-15', count: 1234 },
    ]);
    assert.ok(stationCsv.endsWith('\r\n'));
    assert.ok(stationCsv.includes(`'\u200b=CMD|calc`));
    assert.ok(stationCsv.includes(`"'\n+SUM(1,2)"`));

    const historyCsv = buildHistoricalSeriesCsv([
      { month: '\u2060=1+1', '2019': 10, '2020': Number.NaN },
    ]);
    assert.ok(historyCsv.endsWith('\r\n'));
    assert.ok(historyCsv.includes(`'\u2060=1+1,10,`));

    const report = computeCorridorIntelligence({
      CB1142: { day_cnt: 4200, hour_cnt: 350, cnt_time: '\u200c@EVIL' },
    });
    const corridorCsv = formatCorridorReportAsCsv(report);
    assert.ok(corridorCsv.includes(`,'\u200c@EVIL\r\n`));
  });
});

describe('ARIA live-region announcements', () => {
  it('StationDuelModal renders an always-mounted polite atomic live region', () => {
    const html = renderWithI18n(
      React.createElement(StationDuelModal, {
        isOpen: true,
        onClose: () => {},
        isDark: false,
      }),
    );
    assert.match(
      html,
      /<div[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*class="sr-only"/,
    );
  });

  it('AnalyticsTab renders a polite atomic live region for CSV export announcements', () => {
    const html = renderWithI18n(
      React.createElement(AnalyticsTab, {
        isDark: false,
        cardBgClass: 'bg-white border-slate-200',
      }),
    );
    assert.match(
      html,
      /<span[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*class="sr-only"/,
    );
  });

  it('ShareSnapshotModal renders a polite atomic live region for clipboard copy announcements', () => {
    const html = renderWithI18n(
      React.createElement(ShareSnapshotModal, {
        isOpen: true,
        onClose: () => {},
        isDark: false,
        ytdTotal: 1000000,
        todayTotal: 35000,
        hourTotal: 3200,
        corridorReport: computeCorridorIntelligence({}),
        weather: {
          city: 'Brussels',
          temperature: 18,
          apparentTemperature: 18,
          humidity: 60,
          windSpeed: 10,
          windGusts: 15,
          rain: 0,
          precipitation: 0,
          cloudCover: 35,
          weatherCode: 1,
          isDay: true,
          condition: 'Partly cloudy',
          impactPct: '+12%',
          rideabilityScore: 86,
          rideabilityTier: 'Optimal',
          bestRideWindow: null,
          gearTips: [],
          hourly: [],
          updatedAt: '2026-09-15T10:00:00Z',
          source: 'fallback',
          stale: false,
        },
        selectedStationId: 'CB1142',
      }),
    );
    assert.match(
      html,
      /<span[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*class="sr-only"/,
    );
  });

  it('CounterDetails announces initial history loading with role="status" and aria-live="polite"', () => {
    const html = renderWithI18n(
      React.createElement(CounterDetails, {
        counterId: 'CB1142',
        onClose: () => {},
        isDark: false,
      }),
    );
    const loadingText = translate('en', 'counterLoadingHistory');
    assert.match(
      html,
      /<div[^>]*role="status"[^>]*aria-live="polite"/,
    );
    assert.ok(html.includes(loadingText), `Expected loading text "${loadingText}" in CounterDetails HTML`);
  });
});
