import { CORRIDORS, CORRIDOR_MAP, STATIONS } from '../data/stations';
import type {
  CorridorIntelligenceReport,
  CorridorRollup,
  EcologicalImpact,
  LiveCounterMap,
  LiveCounterReading,
  StationMetadata,
  StationMomentum,
  SurgeStatus
} from '../types';

/** Average Brussels bicycle trip distance in kilometres (Brussels Mobility survey). */
export const BRUSSELS_AVG_TRIP_KM = 4.2;

/** Average displaced passenger car CO2 emissions in grams per kilometre. */
export const CAR_CO2_GRAMS_PER_KM = 171;

/** Number of bicycle passages representing one round-trip car commute avoided. */
export const COMMUTE_PASSAGES_PER_ROUND_TRIP = 2;

export const SURGE_THRESHOLD_PCT = 25;
export const ELEVATED_THRESHOLD_PCT = 10;
export const QUIET_THRESHOLD_PCT = -20;

/**
 * Brussels monthly cycling seasonal factors (0 = Jan .. 11 = Dec),
 * normalized around 1.0 across the full calendar year.
 */
export const SEASONAL_MONTH_MULTIPLIERS: readonly number[] = [
  0.72, // Jan
  0.80, // Feb
  0.96, // Mar
  1.04, // Apr
  1.12, // May
  1.18, // Jun
  0.96, // Jul
  0.92, // Aug
  1.16, // Sep
  1.06, // Oct
  0.90, // Nov
  0.76  // Dec
] as const;

const FORMULA_TRIGGER_RE =
  /^(?:[\s\u00a0\u200b-\u200d\u2060\ufeff]*[=+\-@]|[ \u00a0\u200b-\u200d\u2060\ufeff]*[\t\r\n])/;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.round(value);
}

/**
 * Return the seasonal baseline multiplier for a 0-based UTC month index (0..11).
 */
export function getSeasonalMultiplier(monthIdx: number): number {
  if (!Number.isFinite(monthIdx)) return 1;
  const normalized = ((Math.floor(monthIdx) % 12) + 12) % 12;
  return SEASONAL_MONTH_MULTIPLIERS[normalized] ?? 1;
}

/**
 * Classify a percentage delta against seasonal baseline into a surge status tag.
 */
export function classifySurgeStatus(deltaPct: number): SurgeStatus {
  if (!Number.isFinite(deltaPct)) return 'normal';
  if (deltaPct >= SURGE_THRESHOLD_PCT) return 'surge';
  if (deltaPct >= ELEVATED_THRESHOLD_PCT) return 'elevated';
  if (deltaPct <= QUIET_THRESHOLD_PCT) return 'quiet';
  return 'normal';
}

export interface MomentumOptions {
  monthIdx?: number;
  asOfDate?: Date;
  seasonalFactor?: number;
}

function resolveSeasonalFactor(options?: MomentumOptions): number {
  if (typeof options?.seasonalFactor === 'number' && Number.isFinite(options.seasonalFactor) && options.seasonalFactor > 0) {
    return options.seasonalFactor;
  }
  if (typeof options?.monthIdx === 'number') {
    return getSeasonalMultiplier(options.monthIdx);
  }
  if (options?.asOfDate instanceof Date && !Number.isNaN(options.asOfDate.getTime())) {
    return getSeasonalMultiplier(options.asOfDate.getUTCMonth());
  }
  return 1;
}

/**
 * 1. Commute Momentum & Surge Anomaly Detector
 * Compares live `day_cnt` and `hour_cnt` against the station's seasonal baseline
 * to compute `%` deltas and classify as `surge`, `elevated`, `normal`, or `quiet`.
 */
export function computeStationMomentum(
  station: StationMetadata,
  reading?: LiveCounterReading | null,
  options?: MomentumOptions
): StationMomentum {
  const seasonalFactor = resolveSeasonalFactor(options);
  const baselineDayCount = Math.max(1, Math.round(station.peakDayBikes * seasonalFactor));
  const baselineHourCount = Math.max(1, Math.round(station.peakHourBikes * seasonalFactor));

  const hasDay = typeof reading?.day_cnt === 'number' && Number.isFinite(reading.day_cnt) && reading.day_cnt >= 0;
  const hasHour = typeof reading?.hour_cnt === 'number' && Number.isFinite(reading.hour_cnt) && reading.hour_cnt >= 0;

  const liveDayCount = hasDay ? sanitizeCount(reading?.day_cnt) : 0;
  const liveHourCount = hasHour ? sanitizeCount(reading?.hour_cnt) : 0;

  const dayDeltaPct = round1(((liveDayCount - baselineDayCount) / baselineDayCount) * 100);
  const hourDeltaPct = round1(((liveHourCount - baselineHourCount) / baselineHourCount) * 100);

  let compositeDeltaPct: number;
  if (hasDay && hasHour) {
    compositeDeltaPct = round1(dayDeltaPct * 0.6 + hourDeltaPct * 0.4);
  } else if (hasHour) {
    compositeDeltaPct = hourDeltaPct;
  } else {
    compositeDeltaPct = dayDeltaPct;
  }

  return {
    stationId: station.id,
    shortLabel: station.shortLabel,
    corridor: station.corridor,
    district: station.district,
    liveDayCount,
    liveHourCount,
    baselineDayCount,
    baselineHourCount,
    dayDeltaPct,
    hourDeltaPct,
    compositeDeltaPct,
    status: classifySurgeStatus(compositeDeltaPct),
    observedAt: typeof reading?.cnt_time === 'string' && reading.cnt_time.length > 0 ? reading.cnt_time : null
  };
}

/**
 * 2. Brussels Ecological Impact Calculator
 * Computes estimated km cycled (4.2 km/trip), CO2 avoided (171 g/km displaced car trips),
 * and round-trip car commutes avoided.
 */
export function calculateEcologicalImpact(totalPassages: number): EcologicalImpact {
  const safePassages = sanitizeCount(totalPassages);
  const estimatedKmCycled = round2(safePassages * BRUSSELS_AVG_TRIP_KM);
  const co2AvoidedKg = round2((estimatedKmCycled * CAR_CO2_GRAMS_PER_KM) / 1000);
  const co2AvoidedTonnes = round3(co2AvoidedKg / 1000);
  const carCommutesAvoided = Math.round(safePassages / COMMUTE_PASSAGES_PER_ROUND_TRIP);

  return {
    totalPassages: safePassages,
    avgTripKm: BRUSSELS_AVG_TRIP_KM,
    co2GramsPerKm: CAR_CO2_GRAMS_PER_KM,
    estimatedKmCycled,
    co2AvoidedKg,
    co2AvoidedTonnes,
    carCommutesAvoided
  };
}

const SPEED_BY_STATION_ID = new Map<string, number>(STATIONS.map((s) => [s.id, s.avgSpeedKmh]));

/**
 * 3. Corridor Rollups across all 6 Brussels cycling corridors.
 */
export function computeCorridorRollups(stations: readonly StationMomentum[]): CorridorRollup[] {
  const byCorridor = new Map<string, StationMomentum[]>();
  for (const corridor of CORRIDORS) {
    byCorridor.set(corridor.id, []);
  }
  for (const station of stations) {
    const bucket = byCorridor.get(station.corridor);
    if (bucket) {
      bucket.push(station);
    }
  }

  return CORRIDORS.map((meta) => {
    const members = (byCorridor.get(meta.id) ?? []).slice().sort((a, b) => {
      if (b.liveDayCount !== a.liveDayCount) return b.liveDayCount - a.liveDayCount;
      if (b.compositeDeltaPct !== a.compositeDeltaPct) return b.compositeDeltaPct - a.compositeDeltaPct;
      return a.stationId.localeCompare(b.stationId);
    });

    const totalDayCount = members.reduce((sum, s) => sum + s.liveDayCount, 0);
    const totalHourCount = members.reduce((sum, s) => sum + s.liveHourCount, 0);
    const baselineDayCount = members.reduce((sum, s) => sum + s.baselineDayCount, 0);
    const activeStationCount = members.filter((s) => s.liveDayCount > 0 || s.liveHourCount > 0).length;

    const deltaPct =
      baselineDayCount > 0 ? round1(((totalDayCount - baselineDayCount) / baselineDayCount) * 100) : 0;

    const avgSpeedKmh =
      members.length > 0
        ? round1(members.reduce((sum, s) => sum + (SPEED_BY_STATION_ID.get(s.stationId) ?? 0), 0) / members.length)
        : 0;

    return {
      corridor: meta.id,
      name: meta.name,
      description: meta.description,
      color: meta.color,
      stationCount: members.length,
      activeStationCount,
      totalDayCount,
      totalHourCount,
      baselineDayCount,
      deltaPct,
      status: classifySurgeStatus(deltaPct),
      avgSpeedKmh,
      ecoImpact: calculateEcologicalImpact(totalDayCount),
      topStation: members[0] ?? null,
      stations: members
    };
  }).sort((a, b) => {
    if (b.totalDayCount !== a.totalDayCount) return b.totalDayCount - a.totalDayCount;
    return (CORRIDOR_MAP[a.corridor]?.name ?? a.corridor).localeCompare(CORRIDOR_MAP[b.corridor]?.name ?? b.corridor);
  });
}

/**
 * Return top-moving stations ranked by composite `%` delta descending (tie-broken by live daily volume).
 */
export function getTopMovers(stations: readonly StationMomentum[], limit = 5): StationMomentum[] {
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 5;
  return stations
    .slice()
    .sort((a, b) => {
      if (b.compositeDeltaPct !== a.compositeDeltaPct) {
        return b.compositeDeltaPct - a.compositeDeltaPct;
      }
      if (b.liveDayCount !== a.liveDayCount) {
        return b.liveDayCount - a.liveDayCount;
      }
      return a.stationId.localeCompare(b.stationId);
    })
    .slice(0, safeLimit);
}

export interface CorridorIntelligenceOptions {
  asOfDate?: Date;
  seasonalFactor?: number;
  topMoversLimit?: number;
}

/**
 * Compute full Brussels cycling network intelligence from a live counter map.
 */
export function computeCorridorIntelligence(
  liveData: LiveCounterMap | null | undefined,
  options?: CorridorIntelligenceOptions
): CorridorIntelligenceReport {
  const asOf = options?.asOfDate instanceof Date && !Number.isNaN(options.asOfDate.getTime())
    ? options.asOfDate
    : new Date();
  const seasonalFactor = resolveSeasonalFactor({
    asOfDate: asOf,
    seasonalFactor: options?.seasonalFactor
  });

  const safeLiveData =
    liveData && typeof liveData === 'object' && !Array.isArray(liveData) ? liveData : undefined;
  const stations = STATIONS.map((station) =>
    computeStationMomentum(
      station,
      safeLiveData && Object.prototype.hasOwnProperty.call(safeLiveData, station.id)
        ? safeLiveData[station.id]
        : undefined,
      { seasonalFactor }
    )
  );

  const corridors = computeCorridorRollups(stations);
  const topMovers = getTopMovers(stations, options?.topMoversLimit ?? 5);

  const dayCount = stations.reduce((sum, s) => sum + s.liveDayCount, 0);
  const hourCount = stations.reduce((sum, s) => sum + s.liveHourCount, 0);
  const baselineDayCount = stations.reduce((sum, s) => sum + s.baselineDayCount, 0);
  const activeStations = stations.filter((s) => s.liveDayCount > 0 || s.liveHourCount > 0).length;
  const deltaPct =
    baselineDayCount > 0 ? round1(((dayCount - baselineDayCount) / baselineDayCount) * 100) : 0;

  return {
    generatedAt: asOf.toISOString(),
    seasonalFactor,
    networkTotals: {
      dayCount,
      hourCount,
      baselineDayCount,
      deltaPct,
      status: classifySurgeStatus(deltaPct),
      activeStations,
      totalStations: STATIONS.length
    },
    ecoImpact: calculateEcologicalImpact(dayCount),
    corridors,
    stations,
    topMovers
  };
}

/**
 * 4. RFC-4180 CSV & JSON Open-Data Export with Formula-Injection Neutralization
 * Prefixes spreadsheet formula triggers (`=`, `+`, `-`, `@`, `\t`, `\r`) with `'`.
 */
export function neutralizeCsvFormula(raw: string): string {
  if (raw === null || raw === undefined) return '';
  const str = typeof raw === 'string' ? raw : String(raw);
  if (str.length === 0) return '';
  if (FORMULA_TRIGGER_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Escape a single CSV cell per RFC-4180 while neutralizing formula injection on strings.
 */
export function escapeCsvField(value: unknown): string {
  if (value === null || value === undefined) return '';

  let str: string;
  if (typeof value === 'number') {
    str = Number.isFinite(value) ? String(value) : '';
  } else if (typeof value === 'boolean') {
    str = value ? 'true' : 'false';
  } else {
    str = neutralizeCsvFormula(String(value));
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function serializeCsvRows(headers: readonly string[], rows: ReadonlyArray<readonly unknown[]>): string {
  const lines = [
    headers.map((h) => escapeCsvField(h)).join(','),
    ...rows.map((row) => row.map((cell) => escapeCsvField(cell)).join(','))
  ];
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Export per-station corridor intelligence report as RFC-4180 CSV (CRLF line endings).
 */
export function formatCorridorReportAsCsv(report: CorridorIntelligenceReport): string {
  const headers = [
    'station_id',
    'short_label',
    'corridor',
    'district',
    'live_day_count',
    'live_hour_count',
    'baseline_day_count',
    'baseline_hour_count',
    'day_delta_pct',
    'hour_delta_pct',
    'composite_delta_pct',
    'surge_status',
    'estimated_km_cycled',
    'co2_avoided_kg',
    'observed_at'
  ] as const;

  const safeStations = Array.isArray(report?.stations)
    ? report.stations.filter((station): station is StationMomentum => Boolean(station && typeof station === 'object'))
    : [];

  const rows = safeStations.map((station) => {
    const eco = calculateEcologicalImpact(station.liveDayCount);
    return [
      station.stationId ?? '',
      station.shortLabel ?? '',
      station.corridor ?? '',
      station.district ?? '',
      station.liveDayCount,
      station.liveHourCount,
      station.baselineDayCount,
      station.baselineHourCount,
      station.dayDeltaPct,
      station.hourDeltaPct,
      station.compositeDeltaPct,
      station.status ?? '',
      eco.estimatedKmCycled,
      eco.co2AvoidedKg,
      station.observedAt ?? ''
    ];
  });

  return serializeCsvRows(headers, rows);
}

/**
 * Export corridor-level rollup summary as RFC-4180 CSV (CRLF line endings).
 */
export function formatCorridorsSummaryAsCsv(corridors: readonly CorridorRollup[]): string {
  const headers = [
    'corridor',
    'name',
    'station_count',
    'active_station_count',
    'total_day_count',
    'total_hour_count',
    'baseline_day_count',
    'delta_pct',
    'surge_status',
    'avg_speed_kmh',
    'estimated_km_cycled',
    'co2_avoided_kg',
    'car_commutes_avoided',
    'top_station_id'
  ] as const;

  const safeCorridors = Array.isArray(corridors)
    ? corridors.filter((c): c is CorridorRollup => Boolean(c && typeof c === 'object'))
    : [];

  const rows = safeCorridors.map((c) => {
    const eco = c.ecoImpact && typeof c.ecoImpact === 'object'
      ? c.ecoImpact
      : calculateEcologicalImpact(c.totalDayCount);
    return [
      c.corridor ?? '',
      c.name ?? '',
      c.stationCount,
      c.activeStationCount,
      c.totalDayCount,
      c.totalHourCount,
      c.baselineDayCount,
      c.deltaPct,
      c.status ?? '',
      c.avgSpeedKmh,
      eco.estimatedKmCycled,
      eco.co2AvoidedKg,
      eco.carCommutesAvoided,
      c.topStation?.stationId ?? ''
    ];
  });

  return serializeCsvRows(headers, rows);
}

/**
 * Export corridor intelligence report as a structured Open-Data JSON payload.
 */
export function formatCorridorReportAsJson(
  report: CorridorIntelligenceReport,
  options?: { pretty?: boolean }
): string {
  const envelope = {
    schema: 'fb.netdev.be/corridor-intelligence/v1',
    license: 'CC-BY-SA-4.0',
    source: 'Brussels Mobility / fb.netdev.be',
    generatedAt:
      typeof report?.generatedAt === 'string' && report.generatedAt.length > 0
        ? report.generatedAt
        : new Date().toISOString(),
    data: report ?? null
  };
  return JSON.stringify(envelope, null, options?.pretty ? 2 : undefined);
}
