export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

export interface VisualizationData {
  time: string;
  count: number;
}

export interface HistoricalReport {
  id: string;
  month: string;
  count: number;
}

export type CorridorId =
  | 'eu-quarter'
  | 'canal-axis'
  | 'pentagon'
  | 'sonian-forest'
  | 'ixelles-ulb'
  | 'woluwe-east';

export interface CorridorMeta {
  id: CorridorId;
  name: string;
  description: string;
  color: string;
}

export interface StationCoordinates {
  lat: number;
  lng: number;
}

export interface StationMetadata {
  id: string;
  shortLabel: string;
  street: string;
  caption: string;
  photo: string;
  postalCode: string;
  commune: string;
  district: string;
  corridor: CorridorId;
  coordinates: StationCoordinates;
  avgSpeedKmh: number;
  speedAvgLabel: string;
  peakHourBikes: number;
  peakHourTime: string;
  peakHourLabel: string;
  peakDayBikes: number;
  peakDayLabel: string;
}

export interface LiveCounterReading {
  day_cnt?: number;
  hour_cnt?: number;
  year_cnt?: number;
  cnt_time?: string;
  status?: string;
}

export type LiveCounterMap = Record<string, LiveCounterReading>;

export type SurgeStatus = 'surge' | 'elevated' | 'normal' | 'quiet';

export interface StationMomentum {
  stationId: string;
  shortLabel: string;
  corridor: CorridorId;
  district: string;
  liveDayCount: number;
  liveHourCount: number;
  baselineDayCount: number;
  baselineHourCount: number;
  dayDeltaPct: number;
  hourDeltaPct: number;
  compositeDeltaPct: number;
  status: SurgeStatus;
  observedAt: string | null;
}

export interface EcologicalImpact {
  totalPassages: number;
  avgTripKm: number;
  co2GramsPerKm: number;
  estimatedKmCycled: number;
  co2AvoidedKg: number;
  co2AvoidedTonnes: number;
  carCommutesAvoided: number;
}

export interface CorridorRollup {
  corridor: CorridorId;
  name: string;
  description: string;
  color: string;
  stationCount: number;
  activeStationCount: number;
  totalDayCount: number;
  totalHourCount: number;
  baselineDayCount: number;
  deltaPct: number;
  status: SurgeStatus;
  avgSpeedKmh: number;
  ecoImpact: EcologicalImpact;
  topStation: StationMomentum | null;
  stations: StationMomentum[];
}

export interface NetworkTotals {
  dayCount: number;
  hourCount: number;
  baselineDayCount: number;
  deltaPct: number;
  status: SurgeStatus;
  activeStations: number;
  totalStations: number;
}

export interface CorridorIntelligenceReport {
  generatedAt: string;
  seasonalFactor: number;
  networkTotals: NetworkTotals;
  ecoImpact: EcologicalImpact;
  corridors: CorridorRollup[];
  stations: StationMomentum[];
  topMovers: StationMomentum[];
}

export type TelemetryCacheSource =
  | 'memory'
  | 'disk'
  | 'gcs'
  | 'live'
  | 'synthetic'
  | 'reconciled';

export interface TelemetryFreshness {
  source: TelemetryCacheSource;
  fetchedAt: string;
  stale?: boolean;
  ttlSeconds?: number;
}

export interface HistoricalCountRecord {
  featureID: string;
  count_date: string;
  count: number;
}

export interface HistoricalCountsResponse {
  data: Record<string, HistoricalCountRecord>;
  source: TelemetryCacheSource;
  fetchedAt: string;
  meta: TelemetryFreshness & {
    featureID: string;
    startDate: string;
    endDate: string;
    recordCount: number;
  };
}

export interface MonthlySeriesRow {
  month: string;
  monthIdx: number;
  [year: string]: string | number | null;
}

export interface AnnualTotalEntry {
  year: string;
  total: number;
  projected?: number;
  fill: string;
}

export interface AggregatedStatsResponse {
  schemaVersion: string;
  source: TelemetryCacheSource;
  fetchedAt: string;
  freshness: TelemetryFreshness;
  asOfDate: string;
  lastRefreshedAt: string;
  ttlSeconds: number;
  currentYear: number;
  currentMonthIdx: number;
  currentMonthName: string;
  currentDay: number;
  currentMonthMtd: number;
  currentMonthFullPace: number;
  completedMonthsSum: number;
  ytdRangeLabel: string;
  ytdTotal: number;
  projectedFullYear: number;
  yoyGrowthPct: string;
  dottedScatterData: MonthlySeriesRow[];
  perYearTotals: AnnualTotalEntry[];
  topRecordDays: Array<{ date: string; count: number }>;
  dayOfWeekAverage: Array<{ day: string; count: number; fill: string }>;
  weekdayAvg: number;
  weekendAvg: number;
}
