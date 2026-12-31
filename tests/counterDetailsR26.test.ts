import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  CounterDetails,
  buildStationHistoryCsv,
  type CounterDetailsProps,
  type DailyHistoryRow,
} from '../src/components/CounterDetails';
import { STATIONS } from '../src/data/stations';
import { I18nProvider } from '../src/i18n/useI18n';
import type { LiveCounterReading, StationMetadata } from '../src/types';

// ---------------------------------------------------------------------------
// Fixtures & helpers (R26 offline edge tests)
// ---------------------------------------------------------------------------

const MOCK_STATION: StationMetadata = STATIONS[0]!;

function makeLiveCount(overrides: Partial<LiveCounterReading> = {}): LiveCounterReading {
  return {
    day_cnt: 1250,
    hour_cnt: 120,
    year_cnt: 450000,
    cnt_time: '2026-09-15T09:00:00Z',
    ...overrides,
  };
}

function makeProps(overrides: Partial<CounterDetailsProps> = {}): CounterDetailsProps {
  return {
    counterId: MOCK_STATION.id,
    liveCount: makeLiveCount(),
    onClose: () => {},
    isDark: true,
    ...overrides,
  };
}

describe('CounterDetails & buildStationHistoryCsv R26 Edge Cases', () => {
  it('buildStationHistoryCsv handles empty, malformed, and injection-prone rows safely', () => {
    const maliciousStation: StationMetadata = {
      ...MOCK_STATION,
      id: '=SUM(1,1)',
      shortLabel: '+cmd|' + "' /C calc'",
      corridor: MOCK_STATION.corridor,
      commune: MOCK_STATION.commune,
    };

    const rows: readonly DailyHistoryRow[] = [
      { date: '2026-09-15', fullDate: '2026-09-15T00:00:00Z', count: 1500 },
      null as unknown as DailyHistoryRow,
      undefined as unknown as DailyHistoryRow,
      { date: '2026-09-16', fullDate: '2026-09-16T00:00:00Z', count: NaN },
    ];

    const csv = buildStationHistoryCsv(maliciousStation, rows);
    assert.ok(csv.includes('station_id,short_label,corridor,commune,date,daily_count'));
    // Formula triggers should be neutralized with leading space or quote
    assert.ok(csv.includes("'=SUM(1,1)"));
    assert.ok(csv.includes('2026-09-15'));
  });

  it('CounterDetails renders cleanly across dark/light themes', () => {
    for (const isDark of [true, false] as const) {
      const markup = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(CounterDetails, makeProps({ isDark }))
        )
      );
      assert.ok(markup.length > 0);
      assert.ok(markup.includes(MOCK_STATION.id));
    }
  });

  it('CounterDetails handles missing or unknown counterId gracefully', () => {
    const markup = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(CounterDetails, makeProps({ counterId: 'UNKNOWN_9999' }))
      )
    );
    assert.ok(markup.length > 0);
  });
});
