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
  /^(?:[\s\x00-\x08\x0e-\x1f\x7f-\x9f\u00a0\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]*[=+\-@]|[ \x00-\x08\x0e-\x1f\x7f-\x9f\u00a0\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]*[\t\r\n\v\f])/;

function safeArrayItems<T>(value: unknown): T[] {
  let len = 0;
  try {
    if (!Array.isArray(value)) return [];
    len = value.length;
  } catch {
    return [];
  }
  const out: T[] = [];
  for (let i = 0; i < len; i++) {
    let item: unknown;
    try {
      item = value[i];
    } catch {
      continue;
    }
    if (item && typeof item === 'object') {
      out.push(item as T);
    }
  }
  return out;
}

function safeToString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'symbol') return '';
  try {
    return String(value);
  } catch {
    return '';
  }
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function addSafeCount(sum: number, count: number): number {
  const safeSum = Number.isFinite(sum) && sum >= 0 ? sum : 0;
  const safeCount = Number.isFinite(count) && count >= 0 ? count : 0;
  const next = safeSum + safeCount;
  return Number.isFinite(next) ? normalizeZero(next) : safeSum;
}

function roundTo(value: number, factor: number): number {
  if (!Number.isFinite(value)) return 0;
  const scaled = value * factor;
  if (!Number.isFinite(scaled)) return normalizeZero(value);
  return normalizeZero(Math.round(scaled) / factor);
}

function round1(value: number): number {
  return roundTo(value, 10);
}

function round2(value: number): number {
  return roundTo(value, 100);
}

function round3(value: number): number {
  return roundTo(value, 1000);
}

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return normalizeZero(Math.round(value));
}

function sanitizeBaseline(raw: unknown, seasonalFactor: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return 1;
  }
  const scaled = raw * seasonalFactor;
  if (!Number.isFinite(scaled) || scaled <= 0) {
    return 1;
  }
  return Math.max(1, Math.round(scaled));
}

function computeDeltaPct(live: number, baseline: number): number {
  if (!Number.isFinite(live) || !Number.isFinite(baseline) || baseline <= 0) {
    return 0;
  }
  const raw = ((live - baseline) / baseline) * 100;
  return Number.isFinite(raw) ? round1(raw) : 0;
}

function toFiniteMetric(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
}

function compareDescFinite(a: number, b: number): number {
  const safeA = toFiniteMetric(a);
  const safeB = toFiniteMetric(b);
  if (safeA === safeB) return 0;
  return safeB > safeA ? 1 : -1;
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
  const rawSeasonalFactor = safeGetOwn(options, 'seasonalFactor');
  if (typeof rawSeasonalFactor === 'number' && Number.isFinite(rawSeasonalFactor) && rawSeasonalFactor > 0) {
    return rawSeasonalFactor;
  }
  const rawMonthIdx = safeGetOwn(options, 'monthIdx');
  if (typeof rawMonthIdx === 'number') {
    return getSeasonalMultiplier(rawMonthIdx);
  }
  const rawAsOfDate = safeGetOwn(options, 'asOfDate');
  if (rawAsOfDate instanceof Date && !Number.isNaN(rawAsOfDate.getTime())) {
    return getSeasonalMultiplier(rawAsOfDate.getUTCMonth());
  }
  return 1;
}

function safeGetOwn(obj: unknown, key: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  try {
    return Object.prototype.hasOwnProperty.call(obj, key)
      ? (obj as Record<string, unknown>)[key]
      : undefined;
  } catch {
    return undefined;
  }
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
  const baselineDayCount = sanitizeBaseline(station.peakDayBikes, seasonalFactor);
  const baselineHourCount = sanitizeBaseline(station.peakHourBikes, seasonalFactor);

  const safeReading = reading && typeof reading === 'object' ? reading : null;
  const rawDay = safeGetOwn(safeReading, 'day_cnt');
  const rawHour = safeGetOwn(safeReading, 'hour_cnt');
  const rawCntTime = safeGetOwn(safeReading, 'cnt_time');
  const hasDay = typeof rawDay === 'number' && Number.isFinite(rawDay) && rawDay >= 0;
  const hasHour = typeof rawHour === 'number' && Number.isFinite(rawHour) && rawHour >= 0;

  const liveDayCount = hasDay ? sanitizeCount(rawDay) : 0;
  const liveHourCount = hasHour ? sanitizeCount(rawHour) : 0;

  const dayDeltaPct = computeDeltaPct(liveDayCount, baselineDayCount);
  const hourDeltaPct = computeDeltaPct(liveHourCount, baselineHourCount);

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
    observedAt: typeof rawCntTime === 'string' && rawCntTime.trim().length > 0 ? rawCntTime.trim() : null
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
  const rawCo2Grams = estimatedKmCycled * CAR_CO2_GRAMS_PER_KM;
  const co2AvoidedKg = round2(
    Number.isFinite(rawCo2Grams)
      ? rawCo2Grams / 1000
      : estimatedKmCycled * (CAR_CO2_GRAMS_PER_KM / 1000)
  );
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
  const safeStations = safeArrayItems<StationMomentum>(stations);
  for (const station of safeStations) {
    const corridorId = safeGetOwn(station, 'corridor');
    if (typeof corridorId !== 'string') continue;
    const bucket = byCorridor.get(corridorId);
    if (bucket) {
      bucket.push(station);
    }
  }

  return CORRIDORS.map((meta) => {
    const members = (byCorridor.get(meta.id) ?? []).slice().sort((a, b) => {
      const dayCmp = compareDescFinite(
        sanitizeCount(safeGetOwn(a, 'liveDayCount')),
        sanitizeCount(safeGetOwn(b, 'liveDayCount'))
      );
      if (dayCmp !== 0) return dayCmp;
      const deltaCmp = compareDescFinite(
        safeGetOwn(a, 'compositeDeltaPct') as number,
        safeGetOwn(b, 'compositeDeltaPct') as number
      );
      if (deltaCmp !== 0) return deltaCmp;
      return safeToString(safeGetOwn(a, 'stationId') ?? '').localeCompare(
        safeToString(safeGetOwn(b, 'stationId') ?? '')
      );
    });

    const totalDayCount = members.reduce(
      (sum, s) => addSafeCount(sum, sanitizeCount(safeGetOwn(s, 'liveDayCount'))),
      0
    );
    const totalHourCount = members.reduce(
      (sum, s) => addSafeCount(sum, sanitizeCount(safeGetOwn(s, 'liveHourCount'))),
      0
    );
    const baselineDayCount = members.reduce(
      (sum, s) => addSafeCount(sum, sanitizeCount(safeGetOwn(s, 'baselineDayCount'))),
      0
    );
    const activeStationCount = members.filter(
      (s) =>
        sanitizeCount(safeGetOwn(s, 'liveDayCount')) > 0 ||
        sanitizeCount(safeGetOwn(s, 'liveHourCount')) > 0
    ).length;

    const deltaPct = computeDeltaPct(totalDayCount, baselineDayCount);

    const avgSpeedKmh =
      members.length > 0
        ? round1(
            members.reduce((sum, s) => {
              const id = safeGetOwn(s, 'stationId');
              const speed = typeof id === 'string' ? SPEED_BY_STATION_ID.get(id) : undefined;
              return sum + (typeof speed === 'number' && Number.isFinite(speed) && speed >= 0 ? speed : 0);
            }, 0) / members.length
          )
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
    const totalCmp = compareDescFinite(a.totalDayCount, b.totalDayCount);
    if (totalCmp !== 0) return totalCmp;
    const nameA = Object.prototype.hasOwnProperty.call(CORRIDOR_MAP, a.corridor)
      ? CORRIDOR_MAP[a.corridor].name
      : a.corridor;
    const nameB = Object.prototype.hasOwnProperty.call(CORRIDOR_MAP, b.corridor)
      ? CORRIDOR_MAP[b.corridor].name
      : b.corridor;
    const nameCmp = nameA.localeCompare(nameB);
    if (nameCmp !== 0) return nameCmp;
    return a.corridor.localeCompare(b.corridor);
  });
}

/**
 * Return top-moving stations ranked by composite `%` delta descending (tie-broken by live daily volume).
 */
export function getTopMovers(stations: readonly StationMomentum[], limit = 5): StationMomentum[] {
  const safeStations = safeArrayItems<StationMomentum>(stations);
  if (safeStations.length === 0) return [];
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 5;
  if (safeLimit === 0) return [];
  return safeStations
    .sort((a, b) => {
      const deltaCmp = compareDescFinite(
        safeGetOwn(a, 'compositeDeltaPct') as number,
        safeGetOwn(b, 'compositeDeltaPct') as number
      );
      if (deltaCmp !== 0) return deltaCmp;
      const dayCmp = compareDescFinite(
        sanitizeCount(safeGetOwn(a, 'liveDayCount')),
        sanitizeCount(safeGetOwn(b, 'liveDayCount'))
      );
      if (dayCmp !== 0) return dayCmp;
      return safeToString(safeGetOwn(a, 'stationId') ?? '').localeCompare(
        safeToString(safeGetOwn(b, 'stationId') ?? '')
      );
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
  const rawAsOfDate = safeGetOwn(options, 'asOfDate');
  const asOf = rawAsOfDate instanceof Date && !Number.isNaN(rawAsOfDate.getTime())
    ? rawAsOfDate
    : new Date();
  const seasonalFactor = resolveSeasonalFactor({
    asOfDate: asOf,
    seasonalFactor: safeGetOwn(options, 'seasonalFactor') as number | undefined
  });

  const safeLiveData =
    liveData && typeof liveData === 'object' && !Array.isArray(liveData) ? liveData : undefined;
  const stations = STATIONS.map((station) =>
    computeStationMomentum(
      station,
      safeLiveData ? (safeGetOwn(safeLiveData, station.id) as LiveCounterReading | undefined) : undefined,
      { seasonalFactor }
    )
  );

  const corridors = computeCorridorRollups(stations);
  const rawTopMoversLimit = safeGetOwn(options, 'topMoversLimit');
  const topMovers = getTopMovers(
    stations,
    typeof rawTopMoversLimit === 'number' ? rawTopMoversLimit : 5
  );

  const dayCount = stations.reduce((sum, s) => addSafeCount(sum, s.liveDayCount), 0);
  const hourCount = stations.reduce((sum, s) => addSafeCount(sum, s.liveHourCount), 0);
  const baselineDayCount = stations.reduce((sum, s) => addSafeCount(sum, s.baselineDayCount), 0);
  const activeStations = stations.filter((s) => s.liveDayCount > 0 || s.liveHourCount > 0).length;
  const deltaPct = computeDeltaPct(dayCount, baselineDayCount);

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
  const str = safeToString(raw);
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
    str = neutralizeCsvFormula(safeToString(value));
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

  let rawStations: unknown;
  try {
    rawStations = report?.stations;
  } catch {
    rawStations = undefined;
  }
  const safeStations = safeArrayItems<StationMomentum>(rawStations);

  const rows = safeStations.map((station) => {
    const liveDayCount = sanitizeCount(safeGetOwn(station, 'liveDayCount'));
    const liveHourCount = sanitizeCount(safeGetOwn(station, 'liveHourCount'));
    const eco = calculateEcologicalImpact(liveDayCount);
    return [
      safeGetOwn(station, 'stationId') ?? '',
      safeGetOwn(station, 'shortLabel') ?? '',
      safeGetOwn(station, 'corridor') ?? '',
      safeGetOwn(station, 'district') ?? '',
      liveDayCount,
      liveHourCount,
      safeGetOwn(station, 'baselineDayCount'),
      safeGetOwn(station, 'baselineHourCount'),
      safeGetOwn(station, 'dayDeltaPct'),
      safeGetOwn(station, 'hourDeltaPct'),
      safeGetOwn(station, 'compositeDeltaPct'),
      safeGetOwn(station, 'status') ?? '',
      eco.estimatedKmCycled,
      eco.co2AvoidedKg,
      safeGetOwn(station, 'observedAt') ?? ''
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

  const safeCorridors = safeArrayItems<CorridorRollup>(corridors);

  const rows = safeCorridors.map((c) => {
    const totalDayCount = safeGetOwn(c, 'totalDayCount') as number;
    let eco: EcologicalImpact | null = null;
    try {
      const candidateEco = c.ecoImpact;
      if (
        candidateEco &&
        typeof candidateEco === 'object' &&
        !Array.isArray(candidateEco) &&
        Number.isFinite(candidateEco.estimatedKmCycled) &&
        candidateEco.estimatedKmCycled >= 0 &&
        Number.isFinite(candidateEco.co2AvoidedKg) &&
        candidateEco.co2AvoidedKg >= 0 &&
        Number.isFinite(candidateEco.carCommutesAvoided) &&
        candidateEco.carCommutesAvoided >= 0
      ) {
        eco = candidateEco;
      }
    } catch {
      eco = null;
    }
    const resolvedEco = eco ?? calculateEcologicalImpact(totalDayCount);
    let topStationId = '';
    try {
      topStationId = c.topStation?.stationId ?? '';
    } catch {
      topStationId = '';
    }
    return [
      safeGetOwn(c, 'corridor') ?? '',
      safeGetOwn(c, 'name') ?? '',
      safeGetOwn(c, 'stationCount'),
      safeGetOwn(c, 'activeStationCount'),
      totalDayCount,
      safeGetOwn(c, 'totalHourCount'),
      safeGetOwn(c, 'baselineDayCount'),
      safeGetOwn(c, 'deltaPct'),
      safeGetOwn(c, 'status') ?? '',
      safeGetOwn(c, 'avgSpeedKmh'),
      resolvedEco.estimatedKmCycled,
      resolvedEco.co2AvoidedKg,
      resolvedEco.carCommutesAvoided,
      topStationId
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
  let generatedAt = new Date().toISOString();
  try {
    const rawGeneratedAt = report?.generatedAt;
    if (typeof rawGeneratedAt === 'string' && rawGeneratedAt.trim().length > 0) {
      generatedAt = rawGeneratedAt.trim();
    }
  } catch {
    // Fall back to current ISO timestamp if report.generatedAt getter throws
  }
  const envelope = {
    schema: 'fb.netdev.be/corridor-intelligence/v1',
    license: 'CC-BY-SA-4.0',
    source: 'Brussels Mobility / fb.netdev.be',
    generatedAt,
    data: report ?? null
  };
  const space = safeGetOwn(options, 'pretty') ? 2 : undefined;
  try {
    return JSON.stringify(envelope, null, space);
  } catch {
    const MAX_JSON_DEPTH = 64;
    const ancestors: object[] = [];
    const sanitizeForJson = (value: unknown, depth = 0): unknown => {
      if (typeof value === 'bigint') {
        return value.toString();
      }
      if (!value || typeof value !== 'object') {
        return value;
      }
      if (depth >= MAX_JSON_DEPTH) {
        return '[MaxDepth]';
      }
      if (ancestors.includes(value)) {
        return '[Circular]';
      }
      ancestors.push(value);
      try {
        try {
          const toJson = (value as { toJSON?: unknown }).toJSON;
          if (typeof toJson === 'function') {
            const jsonVal = toJson.call(value);
            if (jsonVal !== value) {
              return sanitizeForJson(jsonVal, depth + 1);
            }
          }
        } catch {
          // Ignore throwing toJSON and fall back to enumerable own keys
        }
        if (Array.isArray(value)) {
          let len = 0;
          try {
            len = value.length;
          } catch {
            return [];
          }
          const out: unknown[] = [];
          for (let i = 0; i < len; i++) {
            try {
              out.push(sanitizeForJson(value[i], depth + 1));
            } catch {
              out.push(null);
            }
          }
          return out;
        }
        const safeObj: Record<string, unknown> = {};
        let keys: string[] = [];
        try {
          keys = Object.keys(value);
        } catch {
          return null;
        }
        for (const k of keys) {
          try {
            safeObj[k] = sanitizeForJson((value as Record<string, unknown>)[k], depth + 1);
          } catch {
            // Skip properties whose getters throw
          }
        }
        return safeObj;
      } finally {
        ancestors.pop();
      }
    };
    return JSON.stringify(sanitizeForJson(envelope), null, space);
  }
}
