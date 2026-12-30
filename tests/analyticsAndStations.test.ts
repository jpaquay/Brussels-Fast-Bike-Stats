import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  ALLOWED_GA4_EVENTS,
  ALLOWED_GA4_EVENT_SET,
  ALLOWED_GA4_PARAMS,
  ALLOWED_GA4_PARAM_SET,
  sanitizeAnalyticsParams,
  sanitizeAnalyticsValue,
  setAnalyticsContext,
  trackEvent,
  type GA4EventName,
} from '../src/services/analytics';
import {
  CORRIDORS,
  CORRIDOR_MAP,
  SHORT_STATION_LABELS,
  STATIONS,
  STATION_DAILY_BASELINES,
  STATION_MAP,
  VALID_COUNTERS,
  getStationById,
  getStationsByCorridor,
  isValidCounterId,
} from '../src/data/stations';
import type { CorridorId } from '../src/types';

// ---------------------------------------------------------------------------
// Global window save/restore helper
// ---------------------------------------------------------------------------

interface SavedGlobal {
  had: boolean;
  descriptor: PropertyDescriptor | undefined;
}

let savedWindow: SavedGlobal | null = null;

function captureWindow(): void {
  if (!savedWindow) {
    const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
    savedWindow = {
      had,
      descriptor: had ? Object.getOwnPropertyDescriptor(globalThis, 'window') : undefined,
    };
  }
}

function setMockWindow(value: unknown): void {
  captureWindow();
  Object.defineProperty(globalThis, 'window', {
    value,
    writable: true,
    configurable: true,
  });
}

function clearWindow(): void {
  captureWindow();
  delete (globalThis as Record<string, unknown>).window;
}

afterEach(() => {
  if (savedWindow) {
    if (savedWindow.had && savedWindow.descriptor) {
      Object.defineProperty(globalThis, 'window', savedWindow.descriptor);
    } else {
      delete (globalThis as Record<string, unknown>).window;
    }
    savedWindow = null;
  }
});

// ---------------------------------------------------------------------------
// Tests: src/services/analytics.ts
// ---------------------------------------------------------------------------

describe('analytics.ts allow-lists, sanitization, and safe transport', () => {
  it('defines unique, non-empty allow-lists matching their ReadonlySet mirrors', () => {
    assert.equal(new Set(ALLOWED_GA4_EVENTS).size, ALLOWED_GA4_EVENTS.length);
    assert.equal(ALLOWED_GA4_EVENT_SET.size, ALLOWED_GA4_EVENTS.length);
    for (const ev of ALLOWED_GA4_EVENTS) {
      assert.match(ev, /^[a-z0-9_]+$/);
      assert.equal(ALLOWED_GA4_EVENT_SET.has(ev), true);
    }

    assert.equal(new Set(ALLOWED_GA4_PARAMS).size, ALLOWED_GA4_PARAMS.length);
    assert.equal(ALLOWED_GA4_PARAM_SET.size, ALLOWED_GA4_PARAMS.length);
    for (const param of ALLOWED_GA4_PARAMS) {
      assert.match(param, /^[a-z0-9_]+$/);
      assert.equal(ALLOWED_GA4_PARAM_SET.has(param), true);
    }
  });

  it('sanitizes primitive edge cases, collapses invalid runs, and caps output at 64 chars', () => {
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(NaN), '');
    assert.equal(sanitizeAnalyticsValue(Infinity), '');
    assert.equal(sanitizeAnalyticsValue(-Infinity), '');
    assert.equal(sanitizeAnalyticsValue({ a: 1 }), '');
    assert.equal(sanitizeAnalyticsValue(['a']), '');
    assert.equal(sanitizeAnalyticsValue(Object.create(null)), '');
    assert.equal(sanitizeAnalyticsValue(Symbol('tok')), '');
    assert.equal(sanitizeAnalyticsValue(() => 'x'), '');

    assert.equal(sanitizeAnalyticsValue(0), '0');
    assert.equal(sanitizeAnalyticsValue(-42.5), '-42.5');
    assert.equal(sanitizeAnalyticsValue(true), 'true');
    assert.equal(sanitizeAnalyticsValue(false), 'false');
    assert.equal(sanitizeAnalyticsValue('EU_Quarter/2026:v1.0-ok'), 'eu_quarter/2026:v1.0-ok');
    assert.equal(sanitizeAnalyticsValue('A   B!!!C'), 'a-b-c');
    assert.equal(sanitizeAnalyticsValue('x'.repeat(64)).length, 64);
    assert.equal(sanitizeAnalyticsValue('x'.repeat(120)).length, 64);
  });

  it('handles missing, null, non-object, and null-prototype parameter bags safely', () => {
    assert.deepEqual(sanitizeAnalyticsParams('tab_switch', undefined), {});
    assert.deepEqual(
      sanitizeAnalyticsParams('tab_switch', null as unknown as Record<string, unknown>),
      {},
    );
    assert.deepEqual(
      sanitizeAnalyticsParams('tab_switch', 'invalid' as unknown as Record<string, unknown>),
      {},
    );

    const bag = Object.create(null) as Record<string, unknown>;
    bag.tab_name = 'Dashboard';
    bag.ui_lang = 'FR';
    bag.email = 'secret@example.com';
    bag.corridor_id = '';
    bag.station_id = undefined;

    assert.deepEqual(sanitizeAnalyticsParams('tab_switch', bag), {
      tab_name: 'dashboard',
      ui_lang: 'fr',
    });
  });

  it('redacts search filter_value regardless of filter_type casing, while preserving non-search filters', () => {
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'SEARCH',
        filter_value: 'Private Home Address 123',
      }),
      { filter_type: 'search', filter_value: 'active' },
    );
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: '  Cleared  ',
      }),
      { filter_type: 'search', filter_value: 'cleared' },
    );
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: '   ',
      }),
      { filter_type: 'search', filter_value: 'cleared' },
    );
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: null,
      }),
      { filter_type: 'search', filter_value: 'cleared' },
    );
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: Symbol('q'),
      }),
      { filter_type: 'search', filter_value: 'cleared' },
    );
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'corridor',
        filter_value: 'EU-Quarter',
      }),
      { filter_type: 'corridor', filter_value: 'eu-quarter' },
    );
  });

  it('ignores disallowed event names and safely no-ops when window or hooks are absent/non-callable', () => {
    clearWindow();
    assert.doesNotThrow(() => trackEvent('tab_switch', { tab_name: 'dashboard' }));
    assert.doesNotThrow(() => setAnalyticsContext({ ui_lang: 'en' }));

    setMockWindow({ ndTrack: 'not-a-fn', ndSetContext: 42 });
    assert.doesNotThrow(() => trackEvent('tab_switch', { tab_name: 'dashboard' }));
    assert.doesNotThrow(() => setAnalyticsContext({ ui_lang: 'en' }));

    const calls: Array<{ name: string; params: Record<string, string> }> = [];
    const ctxCalls: Array<Record<string, string>> = [];
    setMockWindow({
      ndTrack: (name: string, params: Record<string, string>) => calls.push({ name, params }),
      ndSetContext: (ctx: Record<string, string>) => ctxCalls.push(ctx),
    });

    trackEvent('rogue_event' as GA4EventName, { tab_name: 'dashboard' } as never);
    assert.equal(calls.length, 0);

    setAnalyticsContext(null as unknown as { ui_lang: 'en' });
    assert.equal(ctxCalls.length, 0);

    setAnalyticsContext({
      ui_lang: 'NL' as 'nl',
      ui_theme: 'dark',
      tab_name: '',
      email: 'pii@example.com',
    } as Record<string, unknown> as { ui_lang: 'nl'; ui_theme: 'dark'; tab_name: string });
    assert.deepEqual(ctxCalls, [{ ui_lang: 'nl', ui_theme: 'dark' }]);

    trackEvent('station_open', {
      station_id: 'CB1142',
      corridor_id: 'eu-quarter',
      email: 'pii@example.com',
    } as unknown as { station_id: string; corridor_id: string });
    assert.deepEqual(calls, [
      {
        name: 'station_open',
        params: { station_id: 'cb1142', corridor_id: 'eu-quarter' },
      },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Tests: src/data/stations.ts integrity & helper edge cases
// ---------------------------------------------------------------------------

describe('stations.ts data integrity, valid coordinates, and helper edge cases', () => {
  it('has unique corridor IDs, valid hex colors, and exact CORRIDOR_MAP parity', () => {
    const corridorIds = CORRIDORS.map((c) => c.id);
    assert.equal(new Set(corridorIds).size, CORRIDORS.length);
    assert.deepEqual(Object.keys(CORRIDOR_MAP).sort(), [...corridorIds].sort());

    for (const corridor of CORRIDORS) {
      assert.ok(corridor.name.trim().length > 0);
      assert.ok(corridor.description.trim().length > 0);
      assert.match(corridor.color, /^#[0-9a-f]{6}$/i);
      assert.equal(CORRIDOR_MAP[corridor.id], corridor);
    }
  });

  it('has unique station IDs, unique photo paths, valid Brussels coordinates, and consistent numeric/label metadata', () => {
    const ids = STATIONS.map((s) => s.id);
    const photos = STATIONS.map((s) => s.photo);
    assert.equal(new Set(ids).size, STATIONS.length, 'Station IDs must be unique');
    assert.equal(new Set(photos).size, STATIONS.length, 'Station photo paths must be unique');

    for (const station of STATIONS) {
      // Valid ID format and photo path convention
      assert.match(station.id, /^[A-Z0-9]+$/);
      assert.equal(station.photo, `/images/counters/${station.id}.webp`);

      // Valid WGS84 and Brussels-Capital Region coordinates
      const { lat, lng } = station.coordinates;
      assert.equal(Number.isFinite(lat), true);
      assert.equal(Number.isFinite(lng), true);
      assert.ok(lat >= -90 && lat <= 90);
      assert.ok(lng >= -180 && lng <= 180);
      assert.ok(lat >= 50.75 && lat <= 50.95, `${station.id} lat out of Brussels bounds: ${lat}`);
      assert.ok(lng >= 4.25 && lng <= 4.5, `${station.id} lng out of Brussels bounds: ${lng}`);

      // Valid Brussels postal code & corridor reference
      assert.match(station.postalCode, /^1[0-2]\d{2}$/);
      assert.ok(Object.prototype.hasOwnProperty.call(CORRIDOR_MAP, station.corridor));

      // Non-empty descriptive fields
      assert.ok(station.shortLabel.trim().length > 0);
      assert.ok(station.shortLabel.startsWith(station.id));
      assert.ok(station.street.trim().length > 0);
      assert.ok(station.caption.trim().length > 0);
      assert.ok(station.commune.trim().length > 0);
      assert.ok(station.district.trim().length > 0);
      assert.match(station.peakHourTime, /^\d{2}:\d{2}\s+(AM|PM)$/);

      // Positive finite metrics and label parity
      assert.ok(Number.isFinite(station.avgSpeedKmh) && station.avgSpeedKmh > 0 && station.avgSpeedKmh < 50);
      assert.ok(Number.isInteger(station.peakHourBikes) && station.peakHourBikes > 0);
      assert.ok(Number.isInteger(station.peakDayBikes) && station.peakDayBikes >= station.peakHourBikes);

      assert.equal(station.speedAvgLabel, `${station.avgSpeedKmh} km/h`);
      assert.equal(
        station.peakHourLabel,
        `${station.peakHourBikes} bikes/h (${station.peakHourTime})`,
      );
      assert.equal(
        station.peakDayLabel,
        `${station.peakDayBikes.toLocaleString('en-US')} bikes`,
      );
    }
  });

  it('keeps STATION_MAP, VALID_COUNTERS, SHORT_STATION_LABELS, and STATION_DAILY_BASELINES in exact parity', () => {
    const expectedIds = STATIONS.map((s) => s.id).sort();
    assert.deepEqual(Object.keys(STATION_MAP).sort(), expectedIds);
    assert.deepEqual(Array.from(VALID_COUNTERS).sort(), expectedIds);
    assert.deepEqual(Object.keys(SHORT_STATION_LABELS).sort(), expectedIds);
    assert.deepEqual(Object.keys(STATION_DAILY_BASELINES).sort(), expectedIds);
  });

  it('handles edge cases safely in getStationById, isValidCounterId, and getStationsByCorridor', () => {
    const invalidIds = [
      '',
      ' ',
      'cb1101',
      ' CB1101 ',
      'UNKNOWN_999',
      'toString',
      'constructor',
      '__proto__',
      'hasOwnProperty',
    ];
    for (const id of invalidIds) {
      assert.equal(getStationById(id), undefined, `Expected undefined for id '${id}'`);
      assert.equal(isValidCounterId(id), false, `Expected false for id '${id}'`);
    }

    assert.equal(getStationById('CB1101')?.id, 'CB1101');
    assert.equal(isValidCounterId('CB1101'), true);

    assert.deepEqual(getStationsByCorridor('unknown-corridor' as CorridorId), []);

    const euStations = getStationsByCorridor('eu-quarter');
    const originalLen = euStations.length;
    assert.ok(originalLen > 0);
    for (const s of euStations) {
      assert.equal(s.corridor, 'eu-quarter');
    }
    // Returned array must be independent of STATIONS / subsequent calls
    euStations.pop();
    assert.equal(getStationsByCorridor('eu-quarter').length, originalLen);
  });
});
