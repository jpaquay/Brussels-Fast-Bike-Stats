import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import {
  CORRIDORS,
  SHORT_STATION_LABELS,
  STATIONS,
  STATION_DAILY_BASELINES,
  STATION_MAP,
  VALID_COUNTERS,
  getStationById,
  getStationsByCorridor,
  isValidCounterId
} from '../src/data/stations';
import {
  BRUSSELS_AVG_TRIP_KM,
  CAR_CO2_GRAMS_PER_KM,
  calculateEcologicalImpact,
  classifySurgeStatus,
  computeCorridorIntelligence,
  computeCorridorRollups,
  computeStationMomentum,
  escapeCsvField,
  formatCorridorReportAsCsv,
  formatCorridorReportAsJson,
  formatCorridorsSummaryAsCsv,
  getSeasonalMultiplier,
  getTopMovers,
  neutralizeCsvFormula
} from '../src/services/corridorIntelligence';
import type { CorridorId, LiveCounterMap, StationMomentum } from '../src/types';

describe('Canonical Station Registry (src/data/stations.ts)', () => {
  it('contains all 18 Brussels Mobility totems with exact parity against COUNTER_PHOTOS', () => {
    assert.equal(STATIONS.length, 18);
    assert.equal(VALID_COUNTERS.size, 18);

    const photoIds = Object.keys(COUNTER_PHOTOS).sort();
    const stationIds = STATIONS.map((s) => s.id).sort();
    assert.deepEqual(stationIds, photoIds);

    for (const station of STATIONS) {
      const photo = COUNTER_PHOTOS[station.id];
      assert.ok(photo, `Missing COUNTER_PHOTOS entry for ${station.id}`);
      assert.equal(station.photo, photo.photo);
      assert.equal(station.caption, photo.caption);
      assert.equal(station.district, photo.district);
      assert.equal(station.coordinates.lat, photo.lat);
      assert.equal(station.coordinates.lng, photo.lng);
      assert.equal(station.speedAvgLabel, photo.speedAvg);
      assert.equal(station.peakHourLabel, photo.peakHour);
      assert.equal(station.peakDayLabel, photo.peakDay);
      assert.equal(SHORT_STATION_LABELS[station.id], station.shortLabel);
      assert.equal(STATION_DAILY_BASELINES[station.id], station.peakDayBikes);
      assert.equal(getStationById(station.id), station);
      assert.equal(isValidCounterId(station.id), true);

      // Verify coordinates lie within Brussels-Capital Region bounds
      assert.ok(station.coordinates.lat >= 50.75 && station.coordinates.lat <= 50.95);
      assert.ok(station.coordinates.lng >= 4.25 && station.coordinates.lng <= 4.50);
    }

    assert.equal(isValidCounterId('UNKNOWN_999'), false);
    assert.equal(getStationById('UNKNOWN_999'), undefined);
  });

  it('partitions all 18 stations across the 6 canonical Brussels corridors', () => {
    const expectedCorridors: CorridorId[] = [
      'eu-quarter',
      'canal-axis',
      'pentagon',
      'sonian-forest',
      'ixelles-ulb',
      'woluwe-east'
    ];
    assert.deepEqual(
      CORRIDORS.map((c) => c.id),
      expectedCorridors
    );

    let total = 0;
    for (const corridor of expectedCorridors) {
      const members = getStationsByCorridor(corridor);
      assert.ok(members.length > 0, `Corridor ${corridor} should have at least 1 station`);
      total += members.length;
    }
    assert.equal(total, 18);
  });
});

describe('Commute Momentum & Surge Anomaly Detector', () => {
  it('classifies surge, elevated, normal, and quiet thresholds accurately', () => {
    assert.equal(classifySurgeStatus(40), 'surge');
    assert.equal(classifySurgeStatus(25), 'surge');
    assert.equal(classifySurgeStatus(24.9), 'elevated');
    assert.equal(classifySurgeStatus(10), 'elevated');
    assert.equal(classifySurgeStatus(9.9), 'normal');
    assert.equal(classifySurgeStatus(0), 'normal');
    assert.equal(classifySurgeStatus(-19.9), 'normal');
    assert.equal(classifySurgeStatus(-20), 'quiet');
    assert.equal(classifySurgeStatus(-65), 'quiet');
  });

  it('computes seasonal-adjusted deltas and surge tags for live counter readings', () => {
    const station = STATION_MAP['CB1142']; // peakDayBikes=5210, peakHourBikes=610
    assert.ok(station);

    // Neutral seasonal factor (1.0): +30% day and +30% hour => surge
    const surge = computeStationMomentum(
      station,
      { day_cnt: Math.round(5210 * 1.3), hour_cnt: Math.round(610 * 1.3), cnt_time: '2026-06-15T08:45:00Z' },
      { seasonalFactor: 1.0 }
    );
    assert.equal(surge.status, 'surge');
    assert.ok(surge.compositeDeltaPct >= 29.5 && surge.compositeDeltaPct <= 30.5);
    assert.equal(surge.observedAt, '2026-06-15T08:45:00Z');

    // Winter January seasonal factor (0.72): baseline lowers so normal volume becomes surge
    const janFactor = getSeasonalMultiplier(0);
    assert.equal(janFactor, 0.72);
    const winterSurge = computeStationMomentum(
      station,
      { day_cnt: 5210, hour_cnt: 610 },
      { monthIdx: 0 }
    );
    assert.equal(winterSurge.status, 'surge');
    assert.ok(winterSurge.baselineDayCount < station.peakDayBikes);

    // Missing reading => quiet (-100%)
    const quiet = computeStationMomentum(station, null, { seasonalFactor: 1.0 });
    assert.equal(quiet.status, 'quiet');
    assert.equal(quiet.compositeDeltaPct, -100);
    assert.equal(quiet.observedAt, null);
  });

  it('handles non-finite deltas, seasonal month wrapping, partial readings, and invalid options', () => {
    assert.equal(classifySurgeStatus(Number.NaN), 'normal');
    assert.equal(classifySurgeStatus(Number.POSITIVE_INFINITY), 'normal');
    assert.equal(classifySurgeStatus(Number.NEGATIVE_INFINITY), 'normal');

    assert.equal(getSeasonalMultiplier(Number.NaN), 1);
    assert.equal(getSeasonalMultiplier(Number.POSITIVE_INFINITY), 1);
    assert.equal(getSeasonalMultiplier(-1), 0.76); // Dec
    assert.equal(getSeasonalMultiplier(12), 0.72); // Jan
    assert.equal(getSeasonalMultiplier(5.9), 1.18); // floor -> Jun

    const station = STATION_MAP['CB1142'];
    // Invalid seasonalFactor falls back to asOfDate UTC month (Jun = 1.18)
    const viaDate = computeStationMomentum(
      station,
      { day_cnt: station.peakDayBikes, hour_cnt: station.peakHourBikes, cnt_time: '' },
      { seasonalFactor: -2, asOfDate: new Date('2026-06-15T08:00:00Z') }
    );
    assert.equal(viaDate.baselineDayCount, Math.round(station.peakDayBikes * 1.18));
    assert.equal(viaDate.observedAt, null);

    // Invalid asOfDate falls back to neutral factor 1.0
    const viaBadDate = computeStationMomentum(
      station,
      { day_cnt: Number.NaN, hour_cnt: station.peakHourBikes },
      { seasonalFactor: Number.NaN, asOfDate: new Date('not-a-date') }
    );
    assert.equal(viaBadDate.liveDayCount, 0);
    assert.equal(viaBadDate.baselineDayCount, station.peakDayBikes);
    // Hour-only reading uses hourDeltaPct as compositeDeltaPct
    assert.equal(viaBadDate.compositeDeltaPct, viaBadDate.hourDeltaPct);
    assert.equal(viaBadDate.compositeDeltaPct, 0);

    // Day-only reading with negative/non-finite hour_cnt uses dayDeltaPct
    const dayOnly = computeStationMomentum(
      station,
      { day_cnt: Math.round(station.peakDayBikes * 1.15), hour_cnt: -10 },
      { seasonalFactor: 1.0 }
    );
    assert.equal(dayOnly.liveHourCount, 0);
    assert.equal(dayOnly.compositeDeltaPct, dayOnly.dayDeltaPct);
    assert.equal(dayOnly.status, 'elevated');

    // Fractional counts are rounded; zero/NaN ecological inputs stay safe
    assert.equal(calculateEcologicalImpact(0).co2AvoidedTonnes, 0);
    assert.equal(calculateEcologicalImpact(Number.NaN).totalPassages, 0);
    assert.equal(calculateEcologicalImpact(Number.POSITIVE_INFINITY).estimatedKmCycled, 0);
    assert.equal(calculateEcologicalImpact(10.6).totalPassages, 11);
  });
});

describe('Brussels Ecological Impact Calculator', () => {
  it('computes km cycled (4.2 km/trip), CO2 avoided (171 g/km), and car commutes avoided', () => {
    assert.equal(BRUSSELS_AVG_TRIP_KM, 4.2);
    assert.equal(CAR_CO2_GRAMS_PER_KM, 171);

    const impact = calculateEcologicalImpact(1000);
    assert.equal(impact.totalPassages, 1000);
    assert.equal(impact.estimatedKmCycled, 4200);
    // 4200 km * 171 g/km = 718,200 g = 718.2 kg = 0.718 tonnes
    assert.equal(impact.co2AvoidedKg, 718.2);
    assert.equal(impact.co2AvoidedTonnes, 0.718);
    assert.equal(impact.carCommutesAvoided, 500);

    // Handles negative/NaN gracefully
    const zeroImpact = calculateEcologicalImpact(-50);
    assert.equal(zeroImpact.totalPassages, 0);
    assert.equal(zeroImpact.estimatedKmCycled, 0);
    assert.equal(zeroImpact.co2AvoidedKg, 0);
    assert.equal(zeroImpact.carCommutesAvoided, 0);
  });
});

describe('Corridor Rollups & Top Movers', () => {
  it('rolls up all 6 corridors and ranks top movers deterministically', () => {
    const liveData: LiveCounterMap = {};
    for (const s of STATIONS) {
      liveData[s.id] = {
        day_cnt: s.peakDayBikes,
        hour_cnt: s.peakHourBikes,
        cnt_time: '2026-06-15T09:00:00Z'
      };
    }
    // Boost EU Quarter flagship CB1142 (+45%) and Canal CJM90 (+20%)
    liveData['CB1142'] = { day_cnt: Math.round(5210 * 1.45), hour_cnt: Math.round(610 * 1.45), cnt_time: '2026-06-15T09:00:00Z' };
    liveData['CJM90'] = { day_cnt: Math.round(4780 * 1.2), hour_cnt: Math.round(570 * 1.2), cnt_time: '2026-06-15T09:00:00Z' };

    const report = computeCorridorIntelligence(liveData, {
      asOfDate: new Date('2026-06-15T09:00:00Z'),
      seasonalFactor: 1.0,
      topMoversLimit: 3
    });

    assert.equal(report.corridors.length, 6);
    assert.equal(report.stations.length, 18);
    assert.equal(report.networkTotals.activeStations, 18);
    assert.equal(report.networkTotals.totalStations, 18);

    // Sum of corridor day counts must equal network total day count
    const corridorDaySum = report.corridors.reduce((acc, c) => acc + c.totalDayCount, 0);
    assert.equal(corridorDaySum, report.networkTotals.dayCount);

    // Top movers ranked by compositeDeltaPct descending
    assert.equal(report.topMovers.length, 3);
    assert.equal(report.topMovers[0].stationId, 'CB1142');
    assert.equal(report.topMovers[0].status, 'surge');
    assert.equal(report.topMovers[1].stationId, 'CJM90');
    assert.equal(report.topMovers[1].status, 'elevated');

    const top5 = getTopMovers(report.stations, 5);
    assert.equal(top5.length, 5);
    assert.equal(top5[0].stationId, 'CB1142');

    // Defensive handling for non-finite limits and invalid liveData input
    assert.equal(getTopMovers(report.stations, Number.NaN).length, 5);
    assert.equal(getTopMovers(report.stations, Number.POSITIVE_INFINITY).length, 5);
    const badReport = computeCorridorIntelligence('invalid' as unknown as LiveCounterMap);
    assert.equal(badReport.networkTotals.activeStations, 0);
    assert.equal(badReport.stations.length, 18);

    // Empty/null/undefined/array inputs and invalid asOfDate all return clean 0-active reports
    for (const emptyInput of [null, undefined, [] as unknown as LiveCounterMap]) {
      const r = computeCorridorIntelligence(emptyInput, { asOfDate: new Date('invalid') });
      assert.equal(r.networkTotals.activeStations, 0);
      assert.equal(r.networkTotals.dayCount, 0);
      assert.equal(r.corridors.length, 6);
      assert.ok(Date.parse(r.generatedAt) > 0);
    }

    // Empty rollups produce zeroed corridors with topStation=null
    const emptyRollups = computeCorridorRollups([]);
    assert.equal(emptyRollups.length, 6);
    for (const c of emptyRollups) {
      assert.equal(c.stationCount, 0);
      assert.equal(c.activeStationCount, 0);
      assert.equal(c.avgSpeedKmh, 0);
      assert.equal(c.deltaPct, 0);
      assert.equal(c.topStation, null);
    }

    // Unknown corridor entries are ignored; getTopMovers handles negative/zero limits & tie-breaks
    const unknownStation: StationMomentum = {
      stationId: 'GHOST',
      shortLabel: 'Ghost',
      corridor: 'non-existent' as CorridorId,
      district: 'Nowhere',
      liveDayCount: 9999,
      liveHourCount: 999,
      baselineDayCount: 100,
      baselineHourCount: 10,
      dayDeltaPct: 100,
      hourDeltaPct: 100,
      compositeDeltaPct: 100,
      status: 'surge',
      observedAt: null
    };
    const ignoredRollups = computeCorridorRollups([unknownStation]);
    assert.ok(ignoredRollups.every((c) => c.stationCount === 0));

    assert.deepEqual(getTopMovers(report.stations, 0), []);
    assert.deepEqual(getTopMovers(report.stations, -3), []);
    const tiedA: StationMomentum = { ...unknownStation, stationId: 'B', compositeDeltaPct: 10, liveDayCount: 500 };
    const tiedB: StationMomentum = { ...unknownStation, stationId: 'A', compositeDeltaPct: 10, liveDayCount: 500 };
    const tiedC: StationMomentum = { ...unknownStation, stationId: 'C', compositeDeltaPct: 10, liveDayCount: 600 };
    assert.deepEqual(
      getTopMovers([tiedA, tiedB, tiedC], 3).map((s) => s.stationId),
      ['C', 'A', 'B']
    );
  });
});

describe('RFC-4180 CSV & JSON Open-Data Exporters with Formula-Injection Neutralization', () => {
  it('neutralizes spreadsheet formula prefixes (=, +, -, @, tab, CR) and quotes RFC-4180 fields', () => {
    assert.equal(neutralizeCsvFormula('=SUM(A1:A10)'), "'=SUM(A1:A10)");
    assert.equal(neutralizeCsvFormula('+cmd|calc'), "'+cmd|calc");
    assert.equal(neutralizeCsvFormula('-2+3'), "'-2+3");
    assert.equal(neutralizeCsvFormula('@HYPERLINK("http://evil")'), '\'@HYPERLINK("http://evil")');
    assert.equal(neutralizeCsvFormula('Rue de la Loi'), 'Rue de la Loi');

    // RFC-4180 quoting: commas, embedded quotes, newlines
    assert.equal(escapeCsvField('Brussels, 1000'), '"Brussels, 1000"');
    assert.equal(escapeCsvField('He said "bike"'), '"He said ""bike"""');
    assert.equal(escapeCsvField('=1+1,2'), `"'=1+1,2"`);
    // Leading whitespace / NBSP / BOM / tab / CR formula bypasses must also be neutralized
    assert.equal(neutralizeCsvFormula(' =CMD()'), "' =CMD()");
    assert.equal(neutralizeCsvFormula('\u00a0+1+1'), "'\u00a0+1+1");
    assert.equal(neutralizeCsvFormula('\ufeff=1+1'), "'\ufeff=1+1");
    assert.equal(neutralizeCsvFormula('\t=1+1'), "'\t=1+1");
    assert.equal(neutralizeCsvFormula('\r=1+1'), "'\r=1+1");
    assert.equal(neutralizeCsvFormula(''), '');
    assert.equal(neutralizeCsvFormula(null as unknown as string), '');
    assert.equal(neutralizeCsvFormula(undefined as unknown as string), '');
    // Numeric, boolean, and embedded newline handling
    assert.equal(escapeCsvField(-12.5), '-12.5');
    assert.equal(escapeCsvField(Number.NaN), '');
    assert.equal(escapeCsvField(Number.POSITIVE_INFINITY), '');
    assert.equal(escapeCsvField(true), 'true');
    assert.equal(escapeCsvField(false), 'false');
    assert.equal(escapeCsvField('line1\nline2'), '"line1\nline2"');
    assert.equal(escapeCsvField(null), '');
  });

  it('produces valid RFC-4180 CSV (CRLF) and JSON open-data exports', () => {
    const report = computeCorridorIntelligence(
      {
        CB1142: { day_cnt: 6000, hour_cnt: 700, cnt_time: '=2+2' }
      },
      { asOfDate: new Date('2026-06-15T10:00:00Z'), seasonalFactor: 1.0 }
    );

    const csv = formatCorridorReportAsCsv(report);
    assert.ok(csv.endsWith('\r\n'));
    const lines = csv.trimEnd().split('\r\n');
    // 1 header + 18 station rows
    assert.equal(lines.length, 19);
    assert.ok(lines[0].startsWith('station_id,short_label,corridor,'));
    // Verify malicious observed_at cell was neutralized
    const cb1142Row = lines.find((line) => line.startsWith('CB1142,'));
    assert.ok(cb1142Row, 'CB1142 row must exist');
    assert.ok(cb1142Row.endsWith(",'=2+2"), `Expected neutralized formula in row: ${cb1142Row}`);

    const corridorCsv = formatCorridorsSummaryAsCsv(report.corridors);
    assert.equal(corridorCsv.trimEnd().split('\r\n').length, 7); // 1 header + 6 corridors

    const emptyCorridorCsv = formatCorridorsSummaryAsCsv(computeCorridorRollups([]));
    const emptyRows = emptyCorridorCsv.trimEnd().split('\r\n');
    assert.equal(emptyRows.length, 7);
    assert.ok(emptyRows.slice(1).every((row) => row.endsWith(',')));

    const jsonStr = formatCorridorReportAsJson(report, { pretty: true });
    const parsed = JSON.parse(jsonStr);
    assert.equal(parsed.schema, 'fb.netdev.be/corridor-intelligence/v1');
    assert.equal(parsed.license, 'CC-BY-SA-4.0');
    assert.equal(parsed.data.stations.length, 18);
    assert.equal(parsed.data.corridors.length, 6);

    const compactJson = formatCorridorReportAsJson(report);
    assert.equal(compactJson.includes('\n'), false);
    assert.deepEqual(JSON.parse(compactJson), parsed);
  });
});
