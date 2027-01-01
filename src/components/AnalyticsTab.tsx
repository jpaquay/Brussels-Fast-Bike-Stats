import React, { useState, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  BarChart,
  Bar,
  Cell,
} from 'recharts';
import {
  Award,
  Sparkles,
  Filter,
  Activity,
  Thermometer,
  SunMedium,
  BarChart3,
  Calendar,
  Clock,
  Layers,
  RefreshCw,
  Download,
  GitBranch,
  Check,
} from 'lucide-react';
import { COUNTER_PHOTOS } from '../data/counterPhotos';
import { getStationById } from '../data/stations';
import { computeCorridorIntelligence, escapeCsvField } from '../services/corridorIntelligence';
import {
  computeSafeAxisUpperBound,
  formatAxisTick,
  formatPercentAxisTick,
} from '../services/chartAxis';
import { fetchWithRetry, isAbortError } from '../services/fetchWithRetry';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/translations';
import { trackEvent } from '../services/analytics';

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const HISTORICAL_EXPORT_YEARS = ["2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"] as const;

// Full-month 2026 trajectory (Jan-Aug actuals + Sep-Dec seasonal run-rate = 13,510,000 full-year total)
const REFERENCE_2026_FULL_MONTHS = [
  750000,  // Jan (Actual)
  790000,  // Feb (Actual)
  1195000, // Mar (Actual)
  1200000, // Apr (Actual)
  1165000, // May (Actual)
  1415000, // Jun (Actual)
  1110000, // Jul (Actual — Jan..Jul sum = 7,625,000)
  1105000, // Aug (Actual — Jan..Aug sum = 8,730,000)
  1410000, // Sep (Full-month pace; MTD prorated by day of month)
  1290000, // Oct (Projected)
  1140000, // Nov (Projected)
  940000   // Dec (Projected — Full year 2026 sum = 13,510,000)
];

// Verified official monthly counts (2019 - 2025) reconciled so SUM(Jan..Dec) === Annual Total for every year:
// 2019 = 3,130,000 | 2020 = 5,290,000 | 2021 = 7,130,000 | 2022 = 9,790,000
// 2023 = 11,500,000 | 2024 = 11,920,000 | 2025 = 13,445,000
const HISTORICAL_MONTHLY_BASE = [
  { month: "Jan", monthIdx: 1, "2019": 130000, "2020": 315000, "2021": 355000, "2022": 425000, "2023": 675000, "2024": 650000, "2025": 745000 },
  { month: "Feb", monthIdx: 2, "2019": 180000, "2020": 290000, "2021": 400000, "2022": 470000, "2023": 770000, "2024": 810000, "2025": 855000 },
  { month: "Mar", monthIdx: 3, "2019": 220000, "2020": 250000, "2021": 545000, "2022": 770000, "2023": 870000, "2024": 985000, "2025": 1150000 },
  { month: "Apr", monthIdx: 4, "2019": 255000, "2020": 300000, "2021": 625000, "2022": 705000, "2023": 875000, "2024": 1010000, "2025": 1220000 },
  { month: "May", monthIdx: 5, "2019": 285000, "2020": 535000, "2021": 620000, "2022": 1040000, "2023": 1145000, "2024": 1100000, "2025": 1330000 },
  { month: "Jun", monthIdx: 6, "2019": 300000, "2020": 575000, "2021": 735000, "2022": 1085000, "2023": 1365000, "2024": 1215000, "2025": 1420000 },
  { month: "Jul", monthIdx: 7, "2019": 355000, "2020": 475000, "2021": 580000, "2022": 835000, "2023": 940000, "2024": 965000, "2025": 1140000 },
  { month: "Aug", monthIdx: 8, "2019": 290000, "2020": 465000, "2021": 600000, "2022": 920000, "2023": 900000, "2024": 955000, "2025": 1055000 },
  { month: "Sep", monthIdx: 9, "2019": 355000, "2020": 710000, "2021": 945000, "2022": 1050000, "2023": 1295000, "2024": 1185000, "2025": 1340000 },
  { month: "Oct", monthIdx: 10, "2019": 295000, "2020": 515000, "2021": 760000, "2022": 1070000, "2023": 1155000, "2024": 1265000, "2025": 1225000 },
  { month: "Nov", monthIdx: 11, "2019": 235000, "2020": 480000, "2021": 555000, "2022": 860000, "2023": 830000, "2024": 1005000, "2025": 1080000 },
  { month: "Dec", monthIdx: 12, "2019": 230000, "2020": 380000, "2021": 410000, "2022": 560000, "2023": 680000, "2024": 775000, "2025": 885000 }
];

// Normalized Brussels hourly commuter vs. weekend leisure profile (weights sum to 1.0)
const WEEKDAY_HOURLY_WEIGHTS = [
  0.008, 0.004, 0.003, 0.003, 0.005, 0.015,
  0.042, 0.095, 0.132, 0.072, 0.044, 0.045,
  0.052, 0.046, 0.044, 0.054, 0.078, 0.112,
  0.074, 0.036, 0.018, 0.010, 0.005, 0.003,
];

const WEEKEND_HOURLY_WEIGHTS = [
  0.014, 0.010, 0.007, 0.005, 0.004, 0.006,
  0.012, 0.022, 0.040, 0.062, 0.082, 0.094,
  0.096, 0.095, 0.094, 0.088, 0.078, 0.064,
  0.048, 0.032, 0.020, 0.013, 0.008, 0.006,
];

const CORRIDOR_COLORS: readonly string[] = [
  '#2563eb',
  '#0891b2',
  '#7c3aed',
  '#059669',
  '#d97706',
  '#dc2626',
];

export interface CorridorShareItem {
  id: string;
  name: string;
  description: string;
  activeStations: number;
  totalStations: number;
  totalDayCount: number;
  totalHourCount: number;
  shareOfRegionPct: number;
  color: string;
}

export interface HourlyCommuterSignaturePoint {
  hour: string;
  weekday: number;
  weekend: number;
}

/**
 * Build an hourly Weekday vs. Weekend commuter signature profile scaled to
 * the observed Brussels regional weekdayAvg and weekendAvg.
 */
export function buildCommuterHourlySignature(
  weekdayAvg: number,
  weekendAvg: number
): HourlyCommuterSignaturePoint[] {
  const safeWeekday = Number.isFinite(weekdayAvg) && weekdayAvg > 0 ? weekdayAvg : 41848;
  const safeWeekend = Number.isFinite(weekendAvg) && weekendAvg > 0 ? weekendAvg : 23445;

  return WEEKDAY_HOURLY_WEIGHTS.map((wWeight, hourIdx) => ({
    hour: `${String(hourIdx).padStart(2, '0')}:00`,
    weekday: Math.round(safeWeekday * wWeight),
    weekend: Math.round(safeWeekend * (WEEKEND_HOURLY_WEIGHTS[hourIdx] ?? 0)),
  }));
}

export function toFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return fallback;
    return value === 0 ? 0 : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return fallback;
    return parsed === 0 ? 0 : parsed;
  }
  return fallback;
}

function safeTrimmedString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : fallback;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return fallback;
}

export function clampSimulatedTemp(value: unknown, fallback = 21): number {
  const num = toFiniteNumber(value, fallback);
  const clamped = Math.min(55, Math.max(-15, num));
  return clamped === 0 ? 0 : clamped;
}

export function toNonNegativeFinite(value: unknown, fallback = 0): number {
  const num = toFiniteNumber(value, fallback);
  if (!(num >= 0)) return fallback;
  return num === 0 ? 0 : num;
}

export function sanitizeAggregatedStats<T extends Record<string, any>>(
  incoming: Record<string, any>,
  fallback: T
): T {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    return fallback;
  }
  const projectedFullYear = toNonNegativeFinite(
    incoming.projectedFullYear,
    toNonNegativeFinite(fallback.projectedFullYear, 13510000)
  ) || 13510000;

  const rawScatter = Array.isArray(incoming.dottedScatterData) ? incoming.dottedScatterData : [];
  const sanitizedScatter = rawScatter
    .filter((row: unknown): row is Record<string, any> => Boolean(row && typeof row === 'object' && !Array.isArray(row)))
    .map((row: Record<string, any>, idx: number) => {
      const clean: Record<string, any> = {
        month: typeof row.month === 'string' && row.month.trim() ? row.month.trim() : MONTHS[idx % 12],
        monthIdx:
          typeof row.monthIdx === 'number' && Number.isFinite(row.monthIdx) && row.monthIdx >= 1 && row.monthIdx <= 12
            ? Math.trunc(row.monthIdx)
            : (idx % 12) + 1,
      };
      for (const yr of HISTORICAL_EXPORT_YEARS) {
        const val = row[yr];
        if (val === null || val === undefined) {
          clean[yr] = null;
        } else {
          const parsed = toFiniteNumber(val, Number.NaN);
          clean[yr] = Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
        }
      }
      return clean;
    });

  const rawPerYear = Array.isArray(incoming.perYearTotals) ? incoming.perYearTotals : [];
  const sanitizedPerYear = rawPerYear
    .filter((row: unknown): row is Record<string, any> => Boolean(row && typeof row === 'object' && !Array.isArray(row)))
    .map((row: Record<string, any>) => {
      const year = safeTrimmedString(row.year, '');
      const total = toNonNegativeFinite(row.total, 0);
      return {
        ...row,
        year,
        total,
        remainingProjected: year === '2026' ? Math.max(0, projectedFullYear - total) : 0,
      };
    })
    .filter((row: { year: string }) => row.year.length > 0);

  const rawDow = Array.isArray(incoming.dayOfWeekAverage) ? incoming.dayOfWeekAverage : [];
  const sanitizedDow = rawDow
    .filter(
      (row: unknown): row is Record<string, any> =>
        Boolean(
          row &&
            typeof row === 'object' &&
            !Array.isArray(row) &&
            typeof (row as Record<string, unknown>).day === 'string' &&
            ((row as Record<string, unknown>).day as string).trim().length > 0
        )
    )
    .map((row: Record<string, any>) => ({
      ...row,
      count: toNonNegativeFinite(row.count, 0),
    }));

  const rawRecords = Array.isArray(incoming.topRecordDays) ? incoming.topRecordDays : [];
  const sanitizedRecords = rawRecords
    .filter(
      (row: unknown): row is Record<string, any> =>
        Boolean(
          row &&
            typeof row === 'object' &&
            !Array.isArray(row) &&
            typeof (row as Record<string, unknown>).date === 'string' &&
            ((row as Record<string, unknown>).date as string).trim().length > 0
        )
    )
    .map((row: Record<string, any>) => ({
      ...row,
      count: toNonNegativeFinite(row.count, 0),
    }));

  const weekdayAvg = toFiniteNumber(incoming.weekdayAvg, fallback.weekdayAvg);
  const weekendAvg = toFiniteNumber(incoming.weekendAvg, fallback.weekendAvg);
  const ytdTotal = toNonNegativeFinite(incoming.ytdTotal, fallback.ytdTotal);
  const currentMonthFullPace = toNonNegativeFinite(incoming.currentMonthFullPace, fallback.currentMonthFullPace);
  const rawMonthIdx = incoming.currentMonthIdx;
  const currentMonthIdx =
    typeof rawMonthIdx === 'number' && Number.isFinite(rawMonthIdx) && rawMonthIdx >= 0 && rawMonthIdx <= 11
      ? Math.trunc(rawMonthIdx)
      : fallback.currentMonthIdx;
  const rawDay = incoming.currentDay;
  const currentDay =
    typeof rawDay === 'number' && Number.isFinite(rawDay) && rawDay >= 1 && rawDay <= 31
      ? Math.trunc(rawDay)
      : fallback.currentDay;

  return {
    ...fallback,
    schemaVersion:
      typeof incoming.schemaVersion === 'string' && incoming.schemaVersion.trim()
        ? incoming.schemaVersion
        : fallback.schemaVersion,
    asOfDate:
      typeof incoming.asOfDate === 'string' && incoming.asOfDate.trim()
        ? incoming.asOfDate
        : fallback.asOfDate,
    ytdRangeLabel:
      typeof incoming.ytdRangeLabel === 'string' && incoming.ytdRangeLabel.trim()
        ? incoming.ytdRangeLabel
        : fallback.ytdRangeLabel,
    yoyGrowthPct:
      typeof incoming.yoyGrowthPct === 'string' && incoming.yoyGrowthPct.trim()
        ? incoming.yoyGrowthPct
        : fallback.yoyGrowthPct,
    completedMonthsSum: toNonNegativeFinite(incoming.completedMonthsSum, fallback.completedMonthsSum),
    currentMonthMtd: toNonNegativeFinite(incoming.currentMonthMtd, fallback.currentMonthMtd),
    dottedScatterData: sanitizedScatter.length > 0 ? sanitizedScatter : fallback.dottedScatterData,
    perYearTotals: sanitizedPerYear.length > 0 ? sanitizedPerYear : fallback.perYearTotals,
    dayOfWeekAverage: sanitizedDow.length > 0 ? sanitizedDow : fallback.dayOfWeekAverage,
    topRecordDays: sanitizedRecords.length > 0 ? sanitizedRecords : fallback.topRecordDays,
    weekdayAvg: weekdayAvg > 0 ? weekdayAvg : fallback.weekdayAvg,
    weekendAvg: weekendAvg > 0 ? weekendAvg : fallback.weekendAvg,
    ytdTotal,
    projectedFullYear,
    currentMonthFullPace: currentMonthFullPace > 0 ? currentMonthFullPace : fallback.currentMonthFullPace,
    currentMonthIdx,
    currentDay,
  };
}

/**
 * Compute Weekday vs. Weekend commuter signature summary KPIs.
 */
export function computeCommuterSignatureMetrics(
  dayOfWeekAverage: ReadonlyArray<{ day: string; count: number }>,
  weekdayAvg: number,
  weekendAvg: number
) {
  const safeWeekday = Number.isFinite(weekdayAvg) && weekdayAvg > 0 ? weekdayAvg : 41848;
  const safeWeekend = Number.isFinite(weekendAvg) && weekendAvg > 0 ? weekendAvg : 23445;
  const rawRatio = Math.round((safeWeekday / safeWeekend) * 100) / 100;
  const commuterRatio = Number.isFinite(rawRatio) ? (rawRatio === 0 ? 0 : rawRatio) : 0;
  const weeklyWeekdayTotal = safeWeekday * 5;
  const weeklyWeekendTotal = safeWeekend * 2;
  const weeklyTotal = weeklyWeekdayTotal + weeklyWeekendTotal;
  const rawWeekdayShare =
    Number.isFinite(weeklyTotal) && weeklyTotal > 0
      ? Math.round((weeklyWeekdayTotal / weeklyTotal) * 1000) / 10
      : 81.7;
  const weekdaySharePct = rawWeekdayShare === 0 ? 0 : rawWeekdayShare;
  const rawWeekendShare = Math.round((100 - weekdaySharePct) * 10) / 10;
  const validDays = Array.isArray(dayOfWeekAverage)
    ? dayOfWeekAverage.filter(
        (entry) =>
          entry &&
          typeof entry.day === 'string' &&
          entry.day.trim().length > 0 &&
          typeof entry.count === 'number' &&
          Number.isFinite(entry.count) &&
          entry.count >= 0
      )
    : [];
  const rawPeakDay =
    validDays.length > 0
      ? validDays.reduce((best, cur) => (cur.count > best.count ? cur : best), validDays[0])
      : { day: 'Tue', count: 45210 };
  const peakDay =
    rawPeakDay.count === 0 ? { ...rawPeakDay, count: 0 } : rawPeakDay;

  return {
    commuterRatio,
    weekdaySharePct,
    weekendSharePct: rawWeekendShare === 0 ? 0 : rawWeekendShare,
    peakDay,
  };
}

export function sanitizeCsvFilenamePart(raw: unknown, fallback: string): string {
  const safeFallback =
    typeof fallback === 'string' && /^[a-zA-Z0-9_-]+$/.test(fallback) ? fallback : 'export';
  if (typeof raw !== 'string') return safeFallback;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return cleaned || safeFallback;
}

/**
 * Export the 2019–2026 monthly cycling series + annual totals as RFC-4180 CSV (CRLF)
 * with spreadsheet formula-injection neutralization.
 */
export function buildHistoricalSeriesCsv(
  dottedScatterData: ReadonlyArray<Record<string, any>>,
  perYearTotals?: ReadonlyArray<{ year: string; total: number }>
): string {
  const headers = ['month', ...HISTORICAL_EXPORT_YEARS];
  const lines: string[] = [headers.map((h) => escapeCsvField(h)).join(',')];
  const safeRows = Array.isArray(dottedScatterData) ? dottedScatterData : [];

  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue;
    const cells = [
      escapeCsvField(row.month ?? ''),
      ...HISTORICAL_EXPORT_YEARS.map((yr) => {
        const val = row[yr];
        if (val === null || val === undefined) return '';
        const parsed = toFiniteNumber(val, Number.NaN);
        return Number.isFinite(parsed) && parsed >= 0 ? escapeCsvField(parsed) : '';
      }),
    ];
    lines.push(cells.join(','));
  }

  // Append reconciled Annual Total summary row
  const totalsByYear = new Map<string, number>();
  if (Array.isArray(perYearTotals)) {
    for (const item of perYearTotals) {
      if (!item || typeof item !== 'object') continue;
      const yearKey = String(item.year ?? '').trim();
      if (yearKey) {
        totalsByYear.set(yearKey, toNonNegativeFinite(item.total, 0));
      }
    }
  }
  const totalCells = [
    escapeCsvField('Annual Total'),
    ...HISTORICAL_EXPORT_YEARS.map((yr) => {
      if (totalsByYear.has(yr)) {
        return escapeCsvField(totalsByYear.get(yr));
      }
      const sum = safeRows.reduce((acc, r) => {
        const v = r && typeof r === 'object' ? r[yr] : null;
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return acc;
        const next = acc + v;
        return Number.isFinite(next) ? next : acc;
      }, 0);
      return escapeCsvField(sum === 0 ? 0 : sum);
    }),
  ];
  lines.push(totalCells.join(','));

  return `${lines.join('\r\n')}\r\n`;
}

function buildInitialCalendarAwareStats(liveTodaySum = 0) {
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonthIdx = now.getUTCMonth(); // 0 = Jan, 8 = Sep
  const currentDay = now.getUTCDate();
  const daysInMonth = new Date(Date.UTC(currentYear, currentMonthIdx + 1, 0)).getUTCDate();

  const dailyPace = Math.round(REFERENCE_2026_FULL_MONTHS[currentMonthIdx] / daysInMonth);
  const completedDaysInMonth = Math.max(0, currentDay - 1);
  const hourOfDayUtc = now.getUTCHours() + now.getUTCMinutes() / 60;
  const intradayFallback = Math.round(dailyPace * Math.min(1, Math.max(0.15, hourOfDayUtc / 22)));
  const effectiveTodayCount = liveTodaySum > 0 ? liveTodaySum : intradayFallback;

  const currentMonthMtd = completedDaysInMonth * dailyPace + effectiveTodayCount;
  const completedMonthsSum = REFERENCE_2026_FULL_MONTHS
    .slice(0, currentMonthIdx)
    .reduce((acc, v) => acc + v, 0);

  const ytdTotal = completedMonthsSum + currentMonthMtd;
  const projectedFullYear = REFERENCE_2026_FULL_MONTHS.reduce((acc, v) => acc + v, 0); // 13,510,000
  const remainingProjected = Math.max(0, projectedFullYear - ytdTotal);

  const currentYearMonths = REFERENCE_2026_FULL_MONTHS.map((full, idx) => {
    if (idx < currentMonthIdx) return full;
    if (idx === currentMonthIdx) return currentMonthMtd;
    return null;
  });

  const dottedScatterData = HISTORICAL_MONTHLY_BASE.map((row, idx) => ({
    ...row,
    "2026": currentYearMonths[idx]
  }));

  const perYearTotals = [
    { year: "2018", total: 520000, remainingProjected: 0, fill: "#475569" },
    { year: "2019", total: 3130000, remainingProjected: 0, fill: "#f72585" },
    { year: "2020", total: 5290000, remainingProjected: 0, fill: "#7209b7" },
    { year: "2021", total: 7130000, remainingProjected: 0, fill: "#d90429" },
    { year: "2022", total: 9790000, remainingProjected: 0, fill: "#fb8500" },
    { year: "2023", total: 11500000, remainingProjected: 0, fill: "#ffb703" },
    { year: "2024", total: 11920000, remainingProjected: 0, fill: "#80b918" },
    { year: "2025", total: 13445000, remainingProjected: 0, fill: "#00b4d8" },
    { year: "2026", total: ytdTotal, remainingProjected, projected: projectedFullYear, fill: "#10b981" }
  ];

  const topRecordDays = [
    { date: "2025-05-20", count: 74520 },
    { date: "2025-06-25", count: 71240 },
    { date: "2026-09-08", count: 69420 },
    { date: "2025-04-29", count: 65480 },
    { date: "2023-10-05", count: 64950 },
    { date: "2025-10-14", count: 64410 },
    { date: "2025-05-13", count: 63920 },
    { date: "2025-06-19", count: 63680 },
    { date: "2025-06-17", count: 63340 },
    { date: "2025-06-12", count: 62890 }
  ];

  // Reconciled Day of Week Averages (7-day mean = 36,590/day * 365 = 13.36M/yr)
  const dayOfWeekAverage = [
    { day: "Mon", count: 40350, fill: "#3b82f6" },
    { day: "Tue", count: 45210, fill: "#3b82f6" },
    { day: "Wed", count: 42480, fill: "#3b82f6" },
    { day: "Thu", count: 44120, fill: "#3b82f6" },
    { day: "Fri", count: 37080, fill: "#3b82f6" },
    { day: "Sat", count: 24150, fill: "#f59e0b" },
    { day: "Sun", count: 22740, fill: "#f59e0b" }
  ];

  const weekdayAvg = 41848; // (40350 + 45210 + 42480 + 44120 + 37080) / 5
  const weekendAvg = 23445; // (24150 + 22740) / 2

  return {
    schemaVersion: 'v2-verified-2026',
    asOfDate: now.toISOString().slice(0, 10),
    currentMonthIdx,
    currentDay,
    ytdRangeLabel: `Jan–${MONTHS[currentMonthIdx]} ${currentDay}`,
    completedMonthsSum,
    currentMonthMtd,
    currentMonthFullPace: REFERENCE_2026_FULL_MONTHS[currentMonthIdx],
    ytdTotal,
    projectedFullYear,
    yoyGrowthPct: '+0.5%',
    dottedScatterData,
    perYearTotals,
    topRecordDays,
    dayOfWeekAverage,
    weekdayAvg,
    weekendAvg
  };
}

const YEAR_DOT_COLORS: { [key: string]: string } = {
  "2026": "#10b981",
  "2025": "#00b4d8",
  "2024": "#80b918",
  "2023": "#ffb703",
  "2022": "#fb8500",
  "2021": "#d90429",
  "2020": "#7209b7",
  "2019": "#f72585"
};

const SHORT_STATION_NAMES: { [key: string]: string } = {
  'CB1101': 'CB1101 — Avenue des Arts, 1000',
  'CB1142': 'CB1142 — Rue de la Loi, 1000',
  'CB1143': 'CB1143 — Rue de la Loi, 1000',
  'CB2105': 'CB2105 — Boulevard Poincaré, 1070',
  'CAT17': 'CAT17 — Quai de Veeweyde, 1070',
  'CB02411': 'CB02411 — Chaussée de Vilvorde, 1020',
  'CB1599': 'CB1599 — Av. F. Roosevelt, 1050',
  'CB1699': 'CB1699 — Av. F. Roosevelt, 1050',
  'CEE016': 'CEE016 — Av. Général Jacques, 1050',
  'CEK049': 'CEK049 — Bd Général Jacques, 1050',
  'CEK18': 'CEK18 — Avenue de Tervueren, 1040',
  'CEK31': 'CEK31 — Avenue des Nerviens, 1040',
  'CEV011': 'CEV011 — Avenue Léopold III, 1140',
  'CJE181': 'CJE181 — Av. de l\'Exposition, 1090',
  'CJM90': 'CJM90 — Quai Charbonnages, 1080',
  'CLW239': 'CLW239 — Bd de la Woluwe, 1200',
  'COM205': 'COM205 — Bd du Souverain, 1160',
  'CVT387': 'CVT387 — Rue de Hal, 1190'
};

const ALL_YEAR_KEYS = Object.keys(YEAR_DOT_COLORS);
const YEAR_SELECTOR_ORDER = ['2026', '2025', '2024', '2023', '2022', '2021', '2020', '2019'] as const;
const GROUPED_BAR_YEARS = ['2023', '2024', '2025', '2026'] as const;
const SHORT_STATION_IDS = Object.keys(SHORT_STATION_NAMES);

const SCATTER_CHART_MARGIN = { top: 15, right: 24, left: 6, bottom: 5 };
const GROUPED_BAR_MARGIN = { top: 10, right: 10, left: -10, bottom: 0 };
const ANNUAL_BAR_MARGIN = { top: 10, right: 10, left: -20, bottom: 0 };
const CORRIDOR_BAR_MARGIN = { top: 4, right: 24, left: 10, bottom: 4 };
const DAILY_BAR_MARGIN = { top: 10, right: 10, left: -16, bottom: 0 };
const HOURLY_AREA_MARGIN = { top: 10, right: 12, left: -16, bottom: 0 };
const TOP_RECORDS_MARGIN = { top: 5, right: 30, left: 55, bottom: 5 };
const BAR_TOP_RADIUS: [number, number, number, number] = [2, 2, 0, 0];
const BAR_NONE_RADIUS: [number, number, number, number] = [0, 0, 0, 0];
const BAR_ANNUAL_RADIUS: [number, number, number, number] = [4, 4, 0, 0];
const BAR_CORRIDOR_RADIUS: [number, number, number, number] = [0, 6, 6, 0];
const BAR_DAILY_RADIUS: [number, number, number, number] = [6, 6, 0, 0];
const BAR_RECORD_RADIUS: [number, number, number, number] = [0, 4, 4, 0];

/**
 * Filter chart series years against the user's active selection.
 * An empty activeYears selection displays all candidate years.
 */
export function filterVisibleYears(
  years: readonly string[],
  activeYears: readonly string[]
): string[] {
  if (!Array.isArray(years)) return [];
  const safeYears = years.filter(
    (yr): yr is string => typeof yr === 'string' && yr.trim().length > 0
  );
  if (!Array.isArray(activeYears) || activeYears.length === 0) return safeYears;
  const activeSet = new Set(
    activeYears.filter((yr): yr is string => typeof yr === 'string' && yr.trim().length > 0)
  );
  if (activeSet.size === 0) return [];
  return safeYears.filter((yr) => activeSet.has(yr));
}

export interface TemperatureVolumeImpact {
  pct: string;
  color: string;
  badgeKey: TranslationKey;
  badgeVars?: Record<string, number>;
}

/**
 * Pure temperature-to-cycling-volume impact curve for the Brussels sensitivity simulator.
 */
export function computeTemperatureVolumeImpact(temp: number): TemperatureVolumeImpact {
  const safeTemp = Number.isFinite(temp) ? temp : 21;
  if (safeTemp < 0) {
    const drop = Math.min(50, Math.round(15 + Math.abs(safeTemp) * 2.2));
    return {
      pct: `-${drop}%`,
      color: 'text-blue-600 dark:text-blue-400',
      badgeKey: 'tempBadgeFreezing',
      badgeVars: { temp: safeTemp },
    };
  }
  if (safeTemp <= 9) {
    const drop = Math.round(14 - safeTemp * 1.2);
    return {
      pct: `-${drop}%`,
      color: 'text-blue-700 dark:text-blue-400',
      badgeKey: 'tempBadgeCold',
    };
  }
  if (safeTemp <= 18) {
    const gain = Math.round(12 + (safeTemp - 10) * 1.5);
    return {
      pct: `+${gain}%`,
      color: 'text-emerald-600 dark:text-emerald-400',
      badgeKey: 'tempBadgeMild',
    };
  }
  if (safeTemp <= 28) {
    const gain = Math.round(25 + (safeTemp - 19) * 0.9);
    return {
      pct: `+${gain}%`,
      color: 'text-emerald-600 dark:text-emerald-400',
      badgeKey: 'tempBadgeOptimal',
    };
  }
  if (safeTemp <= 34) {
    const gain = Math.round(33 - (safeTemp - 28) * 1.5);
    return {
      pct: `+${gain}%`,
      color: 'text-amber-600 dark:text-amber-400',
      badgeKey: 'tempBadgeSummer',
    };
  }
  if (safeTemp <= 37) {
    const gain = Math.round(24 - (safeTemp - 34) * 4);
    return {
      pct: `+${gain}%`,
      color: 'text-orange-500 dark:text-orange-400',
      badgeKey: 'tempBadgeHot',
    };
  }
  if (safeTemp <= 42) {
    const drop = Math.round(6 + (safeTemp - 37) * 4.5);
    return {
      pct: `-${drop}%`,
      color: 'text-orange-600 dark:text-orange-400',
      badgeKey: 'tempBadgeHeatwave',
    };
  }
  const severeDrop = Math.min(75, Math.round(30 + (safeTemp - 42) * 2.5));
  return {
    pct: `-${severeDrop}%`,
    color: 'text-red-600 dark:text-red-400',
    badgeKey: 'tempBadgeExtremeHeat',
  };
}

/**
 * Build reusable Recharts tooltip/axis/grid style objects keyed by theme polarity.
 */
export function buildAnalyticsChartStyles(isDark: boolean) {
  const baseTooltip = {
    backgroundColor: isDark ? '#0f172a' : '#ffffff',
    borderColor: isDark ? '#1e293b' : '#cbd5e1',
    color: isDark ? '#f8fafc' : '#0f172a',
    borderRadius: '12px',
  };
  const axisStrong = isDark ? '#cbd5e1' : '#0f172a';
  return {
    gridStroke: isDark ? '#334155' : '#e2e8f0',
    scatterGridStroke: isDark ? '#1e293b' : '#cbd5e1',
    axisStroke: isDark ? '#94a3b8' : '#334155',
    axisStrong,
    recordGridStroke: isDark ? '#334155' : '#cbd5e1',
    corridorTick: { fill: axisStrong, fontWeight: 600 },
    recordTick: { fill: axisStrong, fontWeight: 'bold' as const },
    standardTooltip: baseTooltip,
    scatterTooltip: {
      ...baseTooltip,
      borderColor: isDark ? '#334155' : '#cbd5e1',
      boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.25)',
    },
    boldTooltip: {
      ...baseTooltip,
      fontWeight: 'bold' as const,
    },
  };
}

export function AnalyticsTab({ isDark, cardBgClass }: { isDark: boolean; cardBgClass: string }) {
  const { t, formatNumber, getMonthShort, localizeCorridor, localizeDayShort } = useI18n();

  const initialStats = useMemo(() => buildInitialCalendarAwareStats(), []);
  const [aggStats, setAggStats] = useState(initialStats);
  const [activeYears, setActiveYears] = useState<string[]>(["2026", "2025", "2024", "2023", "2022"]);
  const [simulatedTemp, setSimulatedTemp] = useState<number>(21);
  const [selectedIsolatedCounter, setSelectedIsolatedCounter] = useState<string>('CB1142');
  const [commuterViewMode, setCommuterViewMode] = useState<'daily' | 'hourly'>('daily');
  const [csvExported, setCsvExported] = useState(false);
  const [filterAnnouncement, setFilterAnnouncement] = useState('');
  const [liveStationMap, setLiveStationMap] = useState<{ [id: string]: { day_cnt: number; hour_cnt: number; year_cnt: number } }>({});
  const [apiCorridors, setApiCorridors] = useState<{
    source: string;
    regionalDayCount: number;
    corridors: CorridorShareItem[];
  } | null>(null);
  const [stationBackfillStats, setStationBackfillStats] = useState<{
    avg30d: number;
    bestDayCount: number;
    bestDayDate: string;
    total30d: number;
    loading: boolean;
    error: boolean;
  }>({
    avg30d: 4860,
    bestDayCount: 6410,
    bestDayDate: '2026-09-08',
    total30d: 145800,
    loading: false,
    error: false
  });
  const [backfillRetrySeq, setBackfillRetrySeq] = useState<number>(0);

  const lastTrackedTempRef = useRef<number>(21);
  const csvTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRevokeRef = useRef<{ timerId: ReturnType<typeof setTimeout>; url: string } | null>(null);

  useEffect(() => {
    return () => {
      if (csvTimerRef.current) {
        clearTimeout(csvTimerRef.current);
        csvTimerRef.current = null;
      }
      if (pendingRevokeRef.current) {
        clearTimeout(pendingRevokeRef.current.timerId);
        try {
          URL.revokeObjectURL(pendingRevokeRef.current.url);
        } catch {
          // Ignore revoke failures during unmount
        }
        pendingRevokeRef.current = null;
      }
    };
  }, []);

  // Fetch live-reconciled 6-hour SWR stats from backend (/api/aggregated-stats)
  // Guard with schemaVersion === 'v2-verified-2026' so legacy server revisions cannot overwrite verified data
  useEffect(() => {
    const controller = new AbortController();
    fetchWithRetry('/api/aggregated-stats', { signal: controller.signal }, { retries: 1, timeoutMs: 8000 })
      .then(res => {
        const ct = res.headers.get('content-type') || '';
        return res.ok && ct.includes('application/json') ? res.json() : null;
      })
      .then(data => {
        if (
          !controller.signal.aborted &&
          data &&
          data.schemaVersion === 'v2-verified-2026' &&
          Array.isArray(data.dottedScatterData)
        ) {
          setAggStats(prev => sanitizeAggregatedStats(data, prev));
        }
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        // Keep verified calendar-aware local stats
      });
    return () => { controller.abort(); };
  }, []);

  // Fetch live station telemetry (/api/bike-data) so Station Isolator displays real-time day/hour/year counts
  useEffect(() => {
    const controller = new AbortController();
    fetchWithRetry('/api/bike-data', { signal: controller.signal }, { retries: 1, timeoutMs: 8000 })
      .then(res => (res.ok ? res.json() : null))
      .then(json => {
        if (
          !controller.signal.aborted &&
          json?.data &&
          typeof json.data === 'object' &&
          !Array.isArray(json.data)
        ) {
          setLiveStationMap(json.data);
        }
      })
      .catch((err) => {
        if (isAbortError(err)) return;
      });
    return () => { controller.abort(); };
  }, []);

  // Fetch live Brussels corridor share breakdown (/api/corridors)
  useEffect(() => {
    const controller = new AbortController();
    fetchWithRetry('/api/corridors', { signal: controller.signal }, { retries: 1, timeoutMs: 8000 })
      .then(res => {
        const ct = res.headers.get('content-type') || '';
        return res.ok && ct.includes('application/json') ? res.json() : null;
      })
      .then(json => {
        if (!controller.signal.aborted && json && Array.isArray(json.corridors) && json.corridors.length > 0) {
          const items: CorridorShareItem[] = json.corridors
            .filter((c: unknown): c is Record<string, any> => Boolean(c && typeof c === 'object' && !Array.isArray(c)))
            .map((c: Record<string, any>, idx: number) => ({
              id: safeTrimmedString(c.id, `corridor-${idx}`),
              name: safeTrimmedString(c.name, 'Brussels Corridor'),
              description: safeTrimmedString(c.description, ''),
              activeStations: toNonNegativeFinite(c.activeStations, 0),
              totalStations: toNonNegativeFinite(c.totalStations, 0),
              totalDayCount: toNonNegativeFinite(c.totalDayCount, 0),
              totalHourCount: toNonNegativeFinite(c.totalHourCount, 0),
              shareOfRegionPct: Math.min(100, toNonNegativeFinite(c.shareOfRegionPct, 0)),
              color: CORRIDOR_COLORS[idx % CORRIDOR_COLORS.length],
            }));
          if (items.length > 0) {
            const rawRegTotal = toNonNegativeFinite(json.regionalTotals?.dayCount, 0);
            const fallbackRegTotal = items.reduce((s, c) => s + c.totalDayCount, 0);
            setApiCorridors({
              source: safeTrimmedString(json.source, 'live'),
              regionalDayCount:
                rawRegTotal > 0
                  ? rawRegTotal
                  : Number.isFinite(fallbackRegTotal)
                    ? fallbackRegTotal
                    : 0,
              corridors: items,
            });
          }
        }
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        // Deterministic local corridor intelligence fallback used automatically
      });
    return () => { controller.abort(); };
  }, []);

  // Fetch 30-day historical backfill (/api/bike-history-query) whenever selectedIsolatedCounter changes
  useEffect(() => {
    const controller = new AbortController();
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - 30);
    const fmt = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
    const stationMeta = getStationById(selectedIsolatedCounter);
    const baselineDay = toNonNegativeFinite(stationMeta?.peakDayBikes, 0);
    const resetBackfillToBaseline = (isError = false) => {
      setStationBackfillStats({
        avg30d: baselineDay > 0 ? Math.round(baselineDay * 0.85) : 0,
        bestDayCount: baselineDay,
        bestDayDate: end.toISOString().slice(0, 10),
        total30d: baselineDay > 0 ? Math.round(baselineDay * 0.85 * 30) : 0,
        loading: false,
        error: isError,
      });
    };
    setStationBackfillStats(prev => ({ ...prev, loading: true, error: false }));

    fetchWithRetry(
      `/api/bike-history-query?featureID=${encodeURIComponent(selectedIsolatedCounter)}&startDate=${fmt(start)}&endDate=${fmt(end)}`,
      { signal: controller.signal },
      { retries: 1, timeoutMs: 8000 },
    )
      .then(res => (res.ok ? res.json() : null))
      .then(raw => {
        if (controller.signal.aborted) return;
        if (!raw || typeof raw !== 'object') {
          resetBackfillToBaseline(true);
          return;
        }
        const dataObj = raw?.data ?? raw;
        const entries = Array.isArray(dataObj)
          ? dataObj
          : dataObj && typeof dataObj === 'object'
            ? Object.values(dataObj)
            : [];
        let sum = 0;
        let days = 0;
        let bestCnt = 0;
        let bestDate = end.toISOString().slice(0, 10);

        entries.forEach((item: unknown) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return;
          const rec = item as Record<string, unknown>;
          const c =
            typeof rec.count === 'number' && Number.isFinite(rec.count)
              ? rec.count
              : typeof rec.cnt === 'number' && Number.isFinite(rec.cnt)
                ? rec.cnt
                : typeof rec.value === 'number' && Number.isFinite(rec.value)
                  ? rec.value
                  : 0;
          const rawDate = rec.count_date ?? rec.date;
          const dStr = typeof rawDate === 'string' && rawDate.trim() ? rawDate.trim() : '';
          if (c > 0) {
            const nextSum = sum + c;
            if (Number.isFinite(nextSum)) {
              sum = nextSum;
              days += 1;
            }
            if (c > bestCnt) {
              bestCnt = c;
              bestDate = dStr || bestDate;
            }
          }
        });

        if (days > 0) {
          setStationBackfillStats({
            avg30d: Math.round(sum / days),
            bestDayCount: bestCnt,
            bestDayDate: bestDate,
            total30d: sum,
            loading: false,
            error: false
          });
        } else {
          resetBackfillToBaseline();
        }
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        if (!controller.signal.aborted) resetBackfillToBaseline(true);
      });
    return () => { controller.abort(); };
  }, [selectedIsolatedCounter, backfillRetrySeq]);

  const corridorShareData = useMemo(() => {
    if (apiCorridors && apiCorridors.corridors.length > 0) {
      return {
        ...apiCorridors,
        corridors: apiCorridors.corridors.map((c) => ({
          ...c,
          localizedName: localizeCorridor(c.id),
        })),
      };
    }
    const localReport = computeCorridorIntelligence(liveStationMap);
    const totalDay = localReport.corridors.reduce((sum, c) => {
      const dayVal = toNonNegativeFinite(c.totalDayCount, 0);
      const baseVal = toNonNegativeFinite(c.baselineDayCount, 0);
      const effective = dayVal > 0 ? dayVal : baseVal;
      const next = sum + effective;
      return Number.isFinite(next) ? next : sum;
    }, 0);
    const corridors = localReport.corridors.map((c) => {
      const dayVal = toNonNegativeFinite(c.totalDayCount, 0);
      const baseVal = toNonNegativeFinite(c.baselineDayCount, 0);
      const effectiveDay = dayVal > 0 ? dayVal : baseVal;
      return {
        id: c.corridor,
        name: c.name,
        localizedName: localizeCorridor(c.corridor),
        description: c.description,
        activeStations: c.activeStationCount || c.stationCount,
        totalStations: c.stationCount,
        totalDayCount: effectiveDay,
        totalHourCount: c.totalHourCount,
        shareOfRegionPct: totalDay > 0 ? Math.round((effectiveDay / totalDay) * 1000) / 10 : 0,
        color: c.color,
      };
    });
    return {
      source: Object.keys(liveStationMap).length > 0 ? 'live-local' : 'baseline',
      regionalDayCount: totalDay,
      corridors,
    };
  }, [apiCorridors, liveStationMap, localizeCorridor]);

  const localizedScatterData = useMemo(
    () =>
      aggStats.dottedScatterData.map((row: Record<string, any>, idx: number) => {
        const mIdx = typeof row.monthIdx === 'number' ? row.monthIdx - 1 : idx;
        return {
          ...row,
          monthLabel: getMonthShort(mIdx) || row.month,
        };
      }),
    [aggStats.dottedScatterData, getMonthShort]
  );

  const localizedDayOfWeekData = useMemo(
    () =>
      aggStats.dayOfWeekAverage.map((row: { day: string; count: number; fill: string }) => ({
        ...row,
        dayLabel: localizeDayShort(row.day),
      })),
    [aggStats.dayOfWeekAverage, localizeDayShort]
  );

  const localizedYtdRange = useMemo(() => {
    const rawMIdx = aggStats.currentMonthIdx;
    const mIdx =
      typeof rawMIdx === 'number' && Number.isFinite(rawMIdx) && rawMIdx >= 0 && rawMIdx <= 11
        ? Math.trunc(rawMIdx)
        : new Date().getUTCMonth();
    const rawDay = aggStats.currentDay;
    const dayNum =
      typeof rawDay === 'number' && Number.isFinite(rawDay) && rawDay >= 1 && rawDay <= 31
        ? Math.trunc(rawDay)
        : new Date().getUTCDate();
    return `${getMonthShort(0)}–${getMonthShort(mIdx)} ${dayNum}`;
  }, [aggStats.currentMonthIdx, aggStats.currentDay, getMonthShort]);

  const hourlySignatureData = useMemo(
    () => buildCommuterHourlySignature(aggStats.weekdayAvg, aggStats.weekendAvg),
    [aggStats.weekdayAvg, aggStats.weekendAvg]
  );

  const commuterMetrics = useMemo(
    () => computeCommuterSignatureMetrics(aggStats.dayOfWeekAverage, aggStats.weekdayAvg, aggStats.weekendAvg),
    [aggStats.dayOfWeekAverage, aggStats.weekdayAvg, aggStats.weekendAvg]
  );

  const handleExportHistoricalCsv = () => {
    if (
      typeof document === 'undefined' ||
      typeof document.createElement !== 'function' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return;
    }
    const csv = buildHistoricalSeriesCsv(aggStats.dottedScatterData, aggStats.perYearTotals);
    let url = '';
    let didScheduleRevoke = false;
    try {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      if (pendingRevokeRef.current) {
        clearTimeout(pendingRevokeRef.current.timerId);
        try {
          URL.revokeObjectURL(pendingRevokeRef.current.url);
        } catch {
          // Ignore revoke failures on detached blobs
        }
        pendingRevokeRef.current = null;
      }
      url = URL.createObjectURL(blob);
      if (!url) return;
      let didClick = false;
      const link = document.createElement('a');
      const safeDate = sanitizeCsvFilenamePart(
        aggStats.asOfDate,
        new Date().toISOString().slice(0, 10)
      );
      link.href = url;
      link.download = `brussels-cycling-2019-2026-series-${safeDate}.csv`;
      document.body.appendChild(link);
      try {
        link.click();
        didClick = true;
      } finally {
        try {
          if (link.parentNode) {
            link.parentNode.removeChild(link);
          } else {
            document.body.removeChild(link);
          }
        } catch {
          // Already detached
        }
        if (didClick) {
          didScheduleRevoke = true;
          const timerId = setTimeout(() => {
            if (pendingRevokeRef.current?.timerId === timerId) {
              pendingRevokeRef.current = null;
            }
            try {
              if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
                URL.revokeObjectURL(url);
              }
            } catch {
              // Ignore revoke failures in restricted contexts
            }
          }, 1000);
          pendingRevokeRef.current = { timerId, url };
        }
      }
    } catch {
      if (!didScheduleRevoke) {
        if (url) {
          try {
            if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
              URL.revokeObjectURL(url);
            }
          } catch {
            // Ignore revoke failures on detached blobs
          }
        }
      }
      return;
    }
    setCsvExported(true);
    if (csvTimerRef.current) clearTimeout(csvTimerRef.current);
    csvTimerRef.current = setTimeout(() => {
      csvTimerRef.current = null;
      setCsvExported(false);
    }, 2500);
    trackEvent('data_export', {
      export_format: 'csv_history',
      tab_name: 'analytics',
    });
  };

  const descTextClass = isDark ? 'text-slate-400' : 'text-slate-700 font-medium';
  const labelTextClass = isDark ? 'text-slate-400' : 'text-slate-700 font-bold';

  const getYearColor = (yr: string) => {
    if (yr === '2026') return isDark ? '#ffffff' : '#0f172a';
    return Object.prototype.hasOwnProperty.call(YEAR_DOT_COLORS, yr)
      ? YEAR_DOT_COLORS[yr]
      : '#10b981';
  };

  const visibleScatterYears = useMemo(
    () => filterVisibleYears(ALL_YEAR_KEYS, activeYears),
    [activeYears]
  );

  const visibleBarYears = useMemo(
    () => filterVisibleYears(GROUPED_BAR_YEARS, activeYears),
    [activeYears]
  );

  const chartStyles = useMemo(() => buildAnalyticsChartStyles(isDark), [isDark]);

  const tempImpactRaw = useMemo(
    () => computeTemperatureVolumeImpact(simulatedTemp),
    [simulatedTemp]
  );

  const tempImpact = useMemo(
    () => ({
      pct: tempImpactRaw.pct,
      color: tempImpactRaw.color,
      badge: t(tempImpactRaw.badgeKey, tempImpactRaw.badgeVars),
    }),
    [tempImpactRaw, t]
  );

  const safeIsolatedId = Object.prototype.hasOwnProperty.call(SHORT_STATION_NAMES, selectedIsolatedCounter)
    ? selectedIsolatedCounter
    : 'CB1142';
  const photoInfo = Object.prototype.hasOwnProperty.call(COUNTER_PHOTOS, safeIsolatedId)
    ? COUNTER_PHOTOS[safeIsolatedId]
    : COUNTER_PHOTOS['CB1142'];
  const isolatedStationMeta = getStationById(safeIsolatedId);
  const liveIsolatedEntry = Object.prototype.hasOwnProperty.call(liveStationMap, safeIsolatedId)
    ? liveStationMap[safeIsolatedId]
    : undefined;

  const toggleYear = (year: string) => {
    const willBeActive = !activeYears.includes(year);
    const nextYears = activeYears.includes(year)
      ? activeYears.filter(y => y !== year)
      : [...activeYears, year];
    setActiveYears(nextYears);
    setFilterAnnouncement(
      `${year}: ${willBeActive ? 'ON' : 'OFF'} (${nextYears.length})`
    );
    trackEvent('analytics_interact', {
      action: 'year_toggle',
      filter_value: `${year}_${willBeActive ? 'on' : 'off'}`,
    });
  };

  const commitTempAnalytics = (tempVal: number) => {
    if (lastTrackedTempRef.current === tempVal) return;
    lastTrackedTempRef.current = tempVal;
    trackEvent('analytics_interact', {
      action: 'temp_sim',
      filter_value: `${tempVal}c`,
    });
  };

  const monthlyYAxisMax = useMemo(
    () =>
      computeSafeAxisUpperBound(
        localizedScatterData.flatMap((row: Record<string, any>) =>
          ALL_YEAR_KEYS.map((yr) => row[yr])
        ),
        { minMax: 1_600_000 }
      ),
    [localizedScatterData]
  );

  const annualYAxisMax = useMemo(
    () =>
      computeSafeAxisUpperBound(
        aggStats.perYearTotals.map(
          (row: Record<string, any>) =>
            toNonNegativeFinite(row.total, 0) +
            toNonNegativeFinite(row.remainingProjected, 0)
        ),
        { minMax: 15_000_000 }
      ),
    [aggStats.perYearTotals]
  );

  const dailyYAxisMax = useMemo(
    () =>
      computeSafeAxisUpperBound(
        localizedDayOfWeekData.map((row: Record<string, any>) => row.count),
        { minMax: 1_000 }
      ),
    [localizedDayOfWeekData]
  );

  const hourlyYAxisMax = useMemo(
    () =>
      computeSafeAxisUpperBound(
        hourlySignatureData.flatMap((pt) => [pt.weekday, pt.weekend]),
        { minMax: 100 }
      ),
    [hourlySignatureData]
  );

  const topRecordsXAxisMax = useMemo(
    () =>
      computeSafeAxisUpperBound(
        aggStats.topRecordDays.map((row: Record<string, any>) => row.count),
        { minMax: 1_000 }
      ),
    [aggStats.topRecordDays]
  );

  const currentMonthIdxActive =
    typeof aggStats.currentMonthIdx === 'number' &&
    Number.isFinite(aggStats.currentMonthIdx) &&
    aggStats.currentMonthIdx >= 0 &&
    aggStats.currentMonthIdx <= 11
      ? Math.trunc(aggStats.currentMonthIdx)
      : new Date().getUTCMonth();

  return (
    <div className="flex flex-col gap-6 w-full pb-12 min-w-0">
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="analytics-live-region"
        className="sr-only"
      >
        {filterAnnouncement}
      </div>

      {/* Top Banner: Multi-Year Growth Metrics + CSV Open-Data Export */}
      <div className={`border p-4 sm:p-6 rounded-3xl relative overflow-hidden transition-colors ${cardBgClass}`}>
        <div className="flex justify-between items-start flex-wrap gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-3 py-1 bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300 text-xs font-bold rounded-full uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles size={14} className="text-emerald-700 dark:text-emerald-400" aria-hidden="true" /> {t('analyticsBadge')}
              </span>
              <span className={`text-xs flex items-center gap-1 tabular-nums ${descTextClass}`}>
                <RefreshCw size={11} className="text-emerald-700 dark:text-emerald-400" aria-hidden="true" />{' '}
                {t('analyticsVerifiedAsOf', { date: aggStats.asOfDate })}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black mt-2">{t('analyticsMainTitle')}</h1>
            <p className={`text-xs mt-1 ${descTextClass}`}>{t('analyticsMainSubtitle')}</p>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className={`p-3.5 rounded-2xl border text-right ${isDark ? 'bg-black/40 border-white/10' : 'bg-slate-100 border-slate-200'}`}>
              <p className={`text-[10px] uppercase font-bold ${labelTextClass}`}>
                {t('analyticsYtdLabel', { range: localizedYtdRange })}
              </p>
              <p className="text-xl font-black text-blue-700 dark:text-blue-400 mt-0.5 tabular-nums">
                {formatNumber(toNonNegativeFinite(aggStats.ytdTotal, 9576000))} {t('bikesUnit')}
              </p>
              <p className={`text-[10px] tabular-nums ${descTextClass}`}>{t('analyticsYtdBreakdown')}</p>
            </div>
            <div className={`p-3.5 rounded-2xl border text-right ${isDark ? 'bg-black/40 border-white/10' : 'bg-slate-100 border-slate-200'}`}>
              <p className={`text-[10px] uppercase font-bold ${labelTextClass}`}>
                {t('analyticsProjTitle')}
              </p>
              <p className="text-xl font-black text-emerald-700 dark:text-emerald-400 mt-0.5 tabular-nums">
                {formatNumber(aggStats.projectedFullYear || 13510000)} {t('bikesUnit')}
              </p>
              <p className={`text-[10px] tabular-nums ${descTextClass}`}>{t('analyticsProjSub')}</p>
            </div>
          </div>
        </div>

        {/* Interactive Year Selector Chips & CSV Export Actions */}
        <div className="flex items-center justify-between gap-3 mt-6 pt-4 border-t border-slate-500/20 flex-wrap">
          <div role="group" aria-label={t('analyticsCompareYears')} className="flex items-center gap-2 flex-wrap">
            <span className={`text-xs font-bold mr-1 flex items-center gap-1 ${labelTextClass}`}>
              <Filter size={14} aria-hidden="true" /> {t('analyticsCompareYears')}
            </span>
            {YEAR_SELECTOR_ORDER.map(yr => {
              const isAct = activeYears.includes(yr);
              const color = getYearColor(yr);
              return (
                <button
                  key={yr}
                  type="button"
                  aria-pressed={isAct}
                  onClick={() => toggleYear(yr)}
                  className={`px-3 py-1 min-h-[28px] text-xs font-bold rounded-xl transition-all border cursor-pointer tabular-nums inline-flex items-center gap-1.5 ${
                    isAct
                      ? isDark
                        ? 'bg-white/15 text-white border-white/40 shadow-sm'
                        : 'bg-slate-100 text-slate-900 border-slate-400 shadow-sm'
                      : isDark
                        ? 'bg-black/30 text-slate-300 border-white/15 hover:border-white/35'
                        : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/15"
                    style={{ backgroundColor: color, opacity: isAct ? 1 : 0.45 }}
                  />
                  <span>
                    {yr}
                    {yr === "2026" ? ` ${t('analyticsCurrentYearTag')}` : ""}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleExportHistoricalCsv}
              className="px-3 py-1.5 min-h-[32px] rounded-xl text-xs font-bold border border-emerald-400 bg-emerald-100 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300 hover:bg-emerald-200 dark:hover:bg-emerald-500/25 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              {csvExported ? <Check size={14} aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
              {csvExported ? t('analyticsExportedCsv') : t('analyticsExportCsv')}
            </button>
            <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
              {csvExported ? t('analyticsExportedCsv') : ''}
            </span>
            <a
              href="/api/export.csv"
              download="brussels-bike-counters-live.csv"
              onClick={() =>
                trackEvent('data_export', {
                  export_format: 'csv_live',
                  tab_name: 'analytics',
                })
              }
              className="px-3 py-1.5 min-h-[32px] rounded-xl text-xs font-bold border border-blue-300 bg-blue-100 text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300 hover:bg-blue-200 dark:hover:bg-blue-500/25 transition-colors flex items-center gap-1.5"
            >
              <Download size={14} aria-hidden="true" /> {t('analyticsLiveCountersCsv')}
            </a>
          </div>
        </div>
      </div>

      {/* DIAGRAM 1: Aggregated Dotted Scatter / Bubble View */}
      <div className={`border p-4 sm:p-6 rounded-3xl transition-colors min-w-0 ${cardBgClass}`}>
        <div className="flex justify-between items-center mb-4 flex-wrap gap-2">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Layers className="text-amber-600 dark:text-amber-500" size={18} aria-hidden="true" /> {t('analyticsPanel1Title')}
            </h2>
            <p className={`text-xs mt-0.5 ${descTextClass}`}>
              {t('analyticsPanel1Subtitle', { range: localizedYtdRange })}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-bold flex-wrap tabular-nums">
            {ALL_YEAR_KEYS.map(yr => (
              <span key={yr} className="flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-full border border-black/20 inline-block"
                  style={{ backgroundColor: getYearColor(yr) }}
                />
                <span className={descTextClass}>{yr}</span>
              </span>
            ))}
          </div>
        </div>

        <div
          role="region"
          aria-label={t('analyticsPanel1Title')}
          className={`h-[280px] sm:h-[380px] w-full rounded-2xl p-3 sm:p-4 border transition-colors ${
            isDark ? 'bg-slate-950/80 border-white/10' : 'bg-slate-50 border-slate-200'
          }`}
        >
          {localizedScatterData.length === 0 ? (
            <div role="status" className={`h-full w-full flex items-center justify-center text-xs ${descTextClass}`}>
              {t('ecoUnavailable')}
            </div>
          ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={localizedScatterData} margin={SCATTER_CHART_MARGIN}>
              <CartesianGrid strokeDasharray="2 4" stroke={chartStyles.scatterGridStroke} />
              <XAxis dataKey="monthLabel" stroke={chartStyles.axisStroke} fontSize={12} />
              <YAxis
                stroke={chartStyles.axisStroke}
                fontSize={11}
                domain={[0, monthlyYAxisMax]}
                tickFormatter={formatAxisTick}
              />
              <Tooltip
                contentStyle={chartStyles.scatterTooltip}
                formatter={(value: any, name: any, props: any) => {
                  if (value === null || value === undefined) {
                    return [t('analyticsUpcomingMonth'), name];
                  }
                  const numVal = toFiniteNumber(value, Number.NaN);
                  if (!Number.isFinite(numVal)) {
                    return ['—', name];
                  }
                  const rowMonthIdx = typeof props?.payload?.monthIdx === 'number' ? props.payload.monthIdx - 1 : -1;
                  if (name === "2026" && rowMonthIdx === currentMonthIdxActive) {
                    const pace = toNonNegativeFinite(aggStats.currentMonthFullPace, 0) || REFERENCE_2026_FULL_MONTHS[currentMonthIdxActive] || 1410000;
                    return [
                      t('analyticsMtdTooltip', {
                        count: formatNumber(numVal),
                        month: getMonthShort(rowMonthIdx),
                        pace: formatNumber(pace),
                      }),
                      name,
                    ];
                  }
                  return [`${formatNumber(numVal)} ${t('bikesUnit')}`, name];
                }}
              />
              {visibleScatterYears.map(yr => {
                  const lineColor = getYearColor(yr);
                  return (
                    <Line
                      key={yr}
                      type="linear"
                      dataKey={yr}
                      stroke={lineColor}
                      strokeWidth={yr === "2026" ? 2.5 : 1}
                      strokeDasharray={yr === "2026" ? "0" : "3 3"}
                      dot={{
                        r: yr === "2026" ? 6 : 4,
                        fill: lineColor,
                        strokeWidth: 1,
                        stroke: isDark ? '#000000' : '#ffffff',
                      }}
                      connectNulls={false}
                    />
                  );
                })}
            </LineChart>
          </ResponsiveContainer>
          )}
        </div>
        {localizedScatterData.length > 0 && (
        <table className="sr-only">
          <caption>{t('a11yChartDataSummary')}: {t('analyticsPanel1Title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('a11yMonthColumn')}</th>
              <th scope="col">2024</th>
              <th scope="col">2025</th>
              <th scope="col">2026</th>
            </tr>
          </thead>
          <tbody>
            {localizedScatterData.map((row: Record<string, any>, idx: number) => {
              const fmtCell = (val: unknown) => {
                const n = toFiniteNumber(val, Number.NaN);
                return Number.isFinite(n) ? formatNumber(n) : '—';
              };
              return (
                <tr key={`${row.month}-${idx}`}>
                  <td>{row.monthLabel}</td>
                  <td>{fmtCell(row['2024'])}</td>
                  <td>{fmtCell(row['2025'])}</td>
                  <td>{fmtCell(row['2026'])}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        )}
      </div>

      {/* DIAGRAM ROW 2: Per Month Grouped Bar Chart & Per Year Annual Volume */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

        {/* Per Month Grouped Bar Chart */}
        <div className={`lg:col-span-8 border p-4 sm:p-6 rounded-3xl transition-colors min-w-0 ${cardBgClass}`}>
          <div className="flex justify-between items-center mb-4 flex-wrap gap-2">
            <div>
              <h2 className="text-base font-bold flex items-center gap-2">
                <BarChart3 className="text-blue-600 dark:text-blue-400" size={18} aria-hidden="true" /> {t('analyticsPanel2Title')}
              </h2>
              <p className={`text-xs mt-0.5 ${descTextClass}`}>{t('analyticsPanel2Subtitle')}</p>
            </div>
          </div>

          <div className="h-[260px] sm:h-[280px] w-full" role="region" aria-label={t('analyticsPanel2Title')}>
            {localizedScatterData.length === 0 ? (
              <div role="status" className={`h-full w-full flex items-center justify-center text-xs ${descTextClass}`}>
                {t('ecoUnavailable')}
              </div>
            ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={localizedScatterData} margin={GROUPED_BAR_MARGIN}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartStyles.gridStroke} />
                <XAxis dataKey="monthLabel" stroke={chartStyles.axisStroke} fontSize={11} />
                <YAxis
                  stroke={chartStyles.axisStroke}
                  fontSize={10}
                  domain={[0, monthlyYAxisMax]}
                  tickFormatter={formatAxisTick}
                />
                <Tooltip
                  contentStyle={chartStyles.standardTooltip}
                  formatter={(val: any, name: any) => [
                    `${formatNumber(toNonNegativeFinite(val, 0))} ${t('bikesUnit')}`,
                    name,
                  ]}
                />
                {visibleBarYears.map(yr => (
                  <Bar key={yr} dataKey={yr} fill={getYearColor(yr)} radius={BAR_TOP_RADIUS} />
                ))}
              </BarChart>
            </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Per Year Total Volume Bar Chart (Stacked YTD + Remaining Projection for 2026) */}
        <div className={`lg:col-span-4 border p-4 sm:p-6 rounded-3xl flex flex-col justify-between transition-colors min-w-0 ${cardBgClass}`}>
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Calendar className="text-emerald-700 dark:text-emerald-400" size={18} aria-hidden="true" /> {t('analyticsPanel3Title')}
            </h2>
            <p className={`text-xs mt-0.5 ${descTextClass}`}>{t('analyticsPanel3Subtitle')}</p>

            <div className="h-[220px] w-full mt-4" role="region" aria-label={t('analyticsPanel3Title')}>
              {aggStats.perYearTotals.length === 0 ? (
                <div role="status" className={`h-full w-full flex items-center justify-center text-xs ${descTextClass}`}>
                  {t('ecoUnavailable')}
                </div>
              ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={aggStats.perYearTotals} margin={ANNUAL_BAR_MARGIN}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartStyles.gridStroke} />
                  <XAxis dataKey="year" stroke={chartStyles.axisStroke} fontSize={10} />
                  <YAxis
                    stroke={chartStyles.axisStroke}
                    fontSize={10}
                    domain={[0, annualYAxisMax]}
                    tickFormatter={formatAxisTick}
                  />
                  <Tooltip
                    contentStyle={chartStyles.standardTooltip}
                    formatter={(val: any, name: any) => [
                      `${formatNumber(toNonNegativeFinite(val, 0))} ${t('bikesUnit')}`,
                      name === "remainingProjected"
                        ? t('analyticsProjectedRemaining')
                        : t('analyticsRecordedTotalYtd'),
                    ]}
                  />
                  <Bar dataKey="total" stackId="annual" fill="#10b981" radius={BAR_NONE_RADIUS} />
                  <Bar dataKey="remainingProjected" stackId="annual" fill="#34d39966" radius={BAR_ANNUAL_RADIUS} />
                </BarChart>
              </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-500/20 text-xs flex justify-between items-center flex-wrap gap-1 tabular-nums">
            <span className={descTextClass}>
              {t('analyticsRecord2025')} <strong>13.45M {t('bikesUnit')}</strong>
            </span>
            <span className={descTextClass}>
              2026 YTD: <strong>{(toNonNegativeFinite(aggStats.ytdTotal, 0) / 1000000).toFixed(2)}M</strong> (
              {t('analyticsProjShort')}{' '}
              <strong>{(toNonNegativeFinite(aggStats.projectedFullYear, 13510000) / 1000000).toFixed(2)}M</strong>)
            </span>
          </div>
        </div>

      </div>

      {/* DIAGRAM ROW 3: Corridor Share Breakdown & Weekday vs Weekend Commuter Signature */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

        {/* Corridor Share Breakdown */}
        <div className={`lg:col-span-6 border p-4 sm:p-6 rounded-3xl flex flex-col justify-between transition-colors min-w-0 ${cardBgClass}`}>
          <div>
            <div className="flex justify-between items-start gap-2 flex-wrap mb-4">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <GitBranch className="text-cyan-700 dark:text-cyan-400" size={18} aria-hidden="true" /> {t('analyticsPanel4Title')}
                </h2>
                <p className={`text-xs mt-0.5 tabular-nums ${descTextClass}`}>
                  {t('analyticsPanel4Subtitle', {
                    count: formatNumber(corridorShareData.regionalDayCount),
                  })}
                </p>
              </div>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-cyan-100 text-cyan-800 border border-cyan-300 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/30">
                {corridorShareData.source}
              </span>
            </div>

            <div className="h-[220px] w-full" role="region" aria-label={t('analyticsPanel4Title')}>
              {corridorShareData.corridors.length === 0 ? (
                <div role="status" className={`h-full w-full flex items-center justify-center text-xs ${descTextClass}`}>
                  {t('ecoUnavailable')}
                </div>
              ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={corridorShareData.corridors}
                  layout="vertical"
                  margin={CORRIDOR_BAR_MARGIN}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={chartStyles.gridStroke} />
                  <XAxis
                    type="number"
                    stroke={chartStyles.axisStroke}
                    fontSize={10}
                    domain={[0, 100]}
                    tickFormatter={(v) => formatPercentAxisTick(v)}
                  />
                  <YAxis
                    dataKey="localizedName"
                    type="category"
                    width={138}
                    stroke={chartStyles.axisStrong}
                    fontSize={10}
                    tick={chartStyles.corridorTick}
                  />
                  <Tooltip
                    contentStyle={chartStyles.standardTooltip}
                    formatter={(val: any, _name: any, props: any) => [
                      `${toNonNegativeFinite(val, 0)}% (${t('analyticsBikesPerDay', {
                        count: formatNumber(toNonNegativeFinite(props?.payload?.totalDayCount, 0)),
                      })})`,
                      t('analyticsRegionalShareTooltip'),
                    ]}
                  />
                  <Bar dataKey="shareOfRegionPct" radius={BAR_CORRIDOR_RADIUS}>
                    {corridorShareData.corridors.map((entry) => (
                      <Cell key={entry.id} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              )}
            </div>
          </div>

          {corridorShareData.corridors.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-4 pt-3 border-t border-slate-500/20">
            {corridorShareData.corridors.map((corridor) => (
              <div
                key={corridor.id}
                className={`p-2.5 rounded-xl border text-xs flex flex-col gap-1 ${
                  isDark ? 'bg-white/5 border-white/10' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold flex items-center gap-1.5 truncate">
                    <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: corridor.color }} />
                    <span className="truncate">{corridor.localizedName}</span>
                  </span>
                  <span className="font-black text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums">
                    {toNonNegativeFinite(corridor.shareOfRegionPct, 0).toFixed(1)}%
                  </span>
                </div>
                <div className={`flex justify-between text-[11px] tabular-nums ${descTextClass}`}>
                  <span>
                    {t('analyticsBikesPerDay', { count: formatNumber(corridor.totalDayCount) })}
                  </span>
                  <span>
                    {t('analyticsStationsRatio', {
                      active: corridor.activeStations,
                      total: corridor.totalStations,
                    })}
                  </span>
                </div>
              </div>
            ))}
          </div>
          )}
          {corridorShareData.corridors.length > 0 && (
          <table className="sr-only">
            <caption>{t('a11yChartDataSummary')}: {t('analyticsPanel4Title')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('a11yCorridorColumn')}</th>
                <th scope="col">{t('a11yShareColumn')}</th>
                <th scope="col">{t('a11yCountColumn')}</th>
              </tr>
            </thead>
            <tbody>
              {corridorShareData.corridors.map((corridor) => (
                <tr key={corridor.id}>
                  <td>{corridor.localizedName}</td>
                  <td>{toNonNegativeFinite(corridor.shareOfRegionPct, 0).toFixed(1)}%</td>
                  <td>{formatNumber(corridor.totalDayCount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
        </div>

        {/* Weekday vs Weekend Commuter Signature View */}
        <div className={`lg:col-span-6 border p-4 sm:p-6 rounded-3xl flex flex-col justify-between transition-colors min-w-0 ${cardBgClass}`}>
          <div>
            <div className="flex justify-between items-start gap-2 flex-wrap mb-4">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Clock className="text-blue-600 dark:text-blue-400" size={18} aria-hidden="true" /> {t('analyticsPanel5Title')}
                </h2>
                <p className={`text-xs mt-0.5 ${descTextClass}`}>
                  {commuterViewMode === 'daily'
                    ? t('analyticsPanel5SubDaily')
                    : t('analyticsPanel5SubHourly')}
                </p>
              </div>
              <div
                role="tablist"
                aria-label={t('analyticsPanel5Title')}
                className={`inline-flex rounded-xl p-0.5 border text-xs font-bold ${isDark ? 'bg-black/40 border-white/10' : 'bg-slate-100 border-slate-200'}`}
              >
                {(['daily', 'hourly'] as const).map((mode, idx, arr) => {
                  const selected = commuterViewMode === mode;
                  const label = mode === 'daily' ? t('analyticsDailyProfileBtn') : t('analyticsHourlyCurveBtn');
                  const selectMode = (m: 'daily' | 'hourly') => {
                    if (commuterViewMode !== m) {
                      setCommuterViewMode(m);
                      setFilterAnnouncement(
                        m === 'daily'
                          ? t('analyticsDailyProfileBtn')
                          : t('analyticsHourlyCurveBtn')
                      );
                      trackEvent('analytics_interact', {
                        action: 'commuter_view',
                        filter_value: m,
                      });
                    }
                  };
                  return (
                    <button
                      key={mode}
                      id={`commuter-tab-${mode}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls="commuter-signature-panel"
                      tabIndex={selected ? 0 : -1}
                      onKeyDown={(e) => {
                        if (e.defaultPrevented) return;
                        let hasAltGraph = false;
                        if (typeof e.getModifierState === 'function') {
                          try {
                            hasAltGraph = Boolean(e.getModifierState('AltGraph'));
                          } catch {
                            hasAltGraph = false;
                          }
                        }
                        if (
                          e.nativeEvent?.isComposing ||
                          e.nativeEvent?.keyCode === 229 ||
                          e.altKey ||
                          e.ctrlKey ||
                          e.metaKey ||
                          e.shiftKey ||
                          hasAltGraph
                        ) {
                          return;
                        }
                        let nextIdx = -1;
                        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % arr.length;
                        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + arr.length) % arr.length;
                        else if (e.key === 'Home') nextIdx = 0;
                        else if (e.key === 'End') nextIdx = arr.length - 1;
                        if (nextIdx >= 0) {
                          e.preventDefault();
                          const btn = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx];
                          selectMode(arr[nextIdx]);
                          btn?.focus();
                        }
                      }}
                      onClick={() => selectMode(mode)}
                      className={`px-2.5 py-1 min-h-[28px] rounded-lg transition-colors cursor-pointer ${
                        selected ? 'bg-blue-600 text-white shadow-sm' : descTextClass
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="h-[240px] w-full overflow-hidden" role="region" aria-label={t('analyticsPanel5Title')}>
              <AnimatePresence mode="wait">
                <motion.div
                  id="commuter-signature-panel"
                  role="tabpanel"
                  aria-labelledby={`commuter-tab-${commuterViewMode}`}
                  key={commuterViewMode}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="h-[240px] w-full"
                >
                  {commuterViewMode === 'daily' ? (
                    localizedDayOfWeekData.length === 0 ? (
                      <div role="status" className={`h-full w-full flex items-center justify-center text-xs ${descTextClass}`}>
                        {t('ecoUnavailable')}
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={localizedDayOfWeekData} margin={DAILY_BAR_MARGIN}>
                          <CartesianGrid strokeDasharray="3 3" stroke={chartStyles.gridStroke} />
                          <XAxis dataKey="dayLabel" stroke={chartStyles.axisStroke} fontSize={11} />
                          <YAxis stroke={chartStyles.axisStroke} fontSize={10} domain={[0, dailyYAxisMax]} tickFormatter={formatAxisTick} />
                          <Tooltip
                            contentStyle={chartStyles.standardTooltip}
                            formatter={(val: any, _name: any, props: any) => {
                              const isWeekend = props?.payload?.day === 'Sat' || props?.payload?.day === 'Sun';
                              return [
                                `${formatNumber(toNonNegativeFinite(val, 0))} ${t('bikesUnit')}`,
                                isWeekend ? t('analyticsWeekendLeisureAvg') : t('analyticsWeekdayCommuterAvg'),
                              ];
                            }}
                          />
                          <Bar dataKey="count" radius={BAR_DAILY_RADIUS}>
                            {localizedDayOfWeekData.map((entry: any) => (
                              <Cell
                                key={entry.day}
                                fill={entry.day === 'Sat' || entry.day === 'Sun' ? '#f59e0b' : '#3b82f6'}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    )
                  ) : hourlySignatureData.length === 0 ? (
                    <div role="status" className={`h-full w-full flex items-center justify-center text-xs ${descTextClass}`}>
                      {t('ecoUnavailable')}
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={hourlySignatureData} margin={HOURLY_AREA_MARGIN}>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartStyles.gridStroke} />
                        <XAxis dataKey="hour" stroke={chartStyles.axisStroke} fontSize={10} interval={2} />
                        <YAxis stroke={chartStyles.axisStroke} fontSize={10} domain={[0, hourlyYAxisMax]} tickFormatter={formatAxisTick} />
                        <Tooltip
                          contentStyle={chartStyles.standardTooltip}
                          formatter={(val: any, name: any) => [
                            `${formatNumber(toNonNegativeFinite(val, 0))} ${t('duelBikesPerHourUnit')}`,
                            name === 'weekday' ? t('analyticsWeekdayCommuterShort') : t('analyticsWeekendLeisureShort'),
                          ]}
                        />
                        <Area
                          type="monotone"
                          dataKey="weekday"
                          stroke="#3b82f6"
                          fill="#3b82f633"
                          strokeWidth={2.5}
                          dot={hourlySignatureData.length === 1 ? { r: 4, fill: '#3b82f6' } : false}
                        />
                        <Area
                          type="monotone"
                          dataKey="weekend"
                          stroke="#f59e0b"
                          fill="#f59e0b33"
                          strokeWidth={2.5}
                          dot={hourlySignatureData.length === 1 ? { r: 4, fill: '#f59e0b' } : false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-4 pt-3 border-t border-slate-500/20 text-xs tabular-nums">
            <div className={`p-2.5 rounded-xl border ${isDark ? 'bg-blue-500/10 border-blue-500/20' : 'bg-blue-50 border-blue-200'}`}>
              <p className={`text-[10px] uppercase font-bold ${labelTextClass}`}>{t('analyticsWeekdayAvgLabel')}</p>
              <p className="text-sm font-black text-blue-600 dark:text-blue-400">
                {formatNumber(aggStats.weekdayAvg || 41848)}{t('duelPerDaySuffix')}
              </p>
              <p className={`text-[10px] ${descTextClass}`}>
                {t('analyticsOfWeeklyFlow', { pct: commuterMetrics.weekdaySharePct })}
              </p>
            </div>
            <div className={`p-2.5 rounded-xl border ${isDark ? 'bg-amber-500/10 border-amber-500/20' : 'bg-amber-50 border-amber-200'}`}>
              <p className={`text-[10px] uppercase font-bold ${labelTextClass}`}>{t('analyticsWeekendAvgLabel')}</p>
              <p className="text-sm font-black text-amber-600 dark:text-amber-400">
                {formatNumber(aggStats.weekendAvg || 23445)}{t('duelPerDaySuffix')}
              </p>
              <p className={`text-[10px] ${descTextClass}`}>
                {t('analyticsLeisureShare', { pct: commuterMetrics.weekendSharePct })}
              </p>
            </div>
            <div className={`p-2.5 rounded-xl border ${isDark ? 'bg-emerald-500/10 border-emerald-500/20' : 'bg-emerald-50 border-emerald-200'}`}>
              <p className={`text-[10px] uppercase font-bold ${labelTextClass}`}>{t('analyticsCommuterIndexLabel')}</p>
              <p className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                {t('analyticsRatioUnit', { ratio: commuterMetrics.commuterRatio.toFixed(2) })}
              </p>
              <p className={`text-[10px] ${descTextClass}`}>
                {t('analyticsPeakDayLabel', {
                  day: localizeDayShort(commuterMetrics.peakDay.day),
                  count: formatNumber(commuterMetrics.peakDay.count),
                })}
              </p>
            </div>
          </div>
          {commuterViewMode === 'daily' && localizedDayOfWeekData.length > 0 && (
          <table className="sr-only">
            <caption>{t('a11yChartDataSummary')}: {t('analyticsPanel5Title')} ({t('analyticsDailyProfileBtn')})</caption>
            <thead>
              <tr>
                <th scope="col">{t('a11yDateColumn')}</th>
                <th scope="col">{t('a11yCountColumn')}</th>
              </tr>
            </thead>
            <tbody>
              {localizedDayOfWeekData.map((entry: { day: string; dayLabel: string; count: number }) => (
                <tr key={entry.day}>
                  <td>{entry.dayLabel}</td>
                  <td>{formatNumber(toNonNegativeFinite(entry.count, 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
          {commuterViewMode === 'hourly' && hourlySignatureData.length > 0 && (
          <table className="sr-only">
            <caption>{t('a11yChartDataSummary')}: {t('analyticsPanel5Title')} ({t('analyticsHourlyCurveBtn')})</caption>
            <thead>
              <tr>
                <th scope="col">{t('a11yDateColumn')}</th>
                <th scope="col">{t('a11yWeekdayColumn')}</th>
                <th scope="col">{t('a11yWeekendColumn')}</th>
              </tr>
            </thead>
            <tbody>
              {hourlySignatureData.map((pt) => (
                <tr key={pt.hour}>
                  <td>{pt.hour}</td>
                  <td>{formatNumber(toNonNegativeFinite(pt.weekday, 0))}</td>
                  <td>{formatNumber(toNonNegativeFinite(pt.weekend, 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
        </div>

      </div>

      {/* DIAGRAM ROW 4: Top 10 Single-Day Record Volumes */}
      <div className={`border p-4 sm:p-6 rounded-3xl transition-colors min-w-0 ${cardBgClass}`}>
        <div className="flex justify-between items-center mb-4 flex-wrap gap-2">
          <div>
            <h2 className={`text-base font-black flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
              <Award className="text-purple-600 dark:text-purple-400" size={18} aria-hidden="true" /> {t('analyticsPanel6Title')}
            </h2>
            <p className={`text-xs mt-0.5 ${descTextClass}`}>{t('analyticsPanel6Subtitle')}</p>
          </div>
        </div>

        <div className="h-[260px] w-full" role="region" aria-label={t('analyticsPanel6Title')}>
          {aggStats.topRecordDays.length === 0 ? (
            <div role="status" className={`h-full w-full flex items-center justify-center text-xs ${descTextClass}`}>
              {t('ecoUnavailable')}
            </div>
          ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={aggStats.topRecordDays} layout="vertical" margin={TOP_RECORDS_MARGIN}>
              <CartesianGrid strokeDasharray="3 3" stroke={chartStyles.recordGridStroke} />
              <XAxis
                type="number"
                stroke={chartStyles.axisStrong}
                fontSize={11}
                domain={[0, topRecordsXAxisMax]}
                tick={chartStyles.recordTick}
                tickFormatter={formatAxisTick}
              />
              <YAxis
                dataKey="date"
                type="category"
                stroke={chartStyles.axisStrong}
                fontSize={11}
                tick={chartStyles.recordTick}
              />
              <Tooltip
                contentStyle={chartStyles.boldTooltip}
                formatter={(val: any) => [
                  `${formatNumber(toNonNegativeFinite(val, 0))} ${t('bikesUnit')}`,
                  t('analyticsRecordCountTooltip'),
                ]}
              />
              <Bar dataKey="count" fill="#8b5cf6" radius={BAR_RECORD_RADIUS} />
            </BarChart>
          </ResponsiveContainer>
          )}
        </div>
        {aggStats.topRecordDays.length > 0 && (
        <table className="sr-only">
          <caption>{t('a11yChartDataSummary')}: {t('analyticsPanel6Title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('a11yDateColumn')}</th>
              <th scope="col">{t('a11yCountColumn')}</th>
            </tr>
          </thead>
          <tbody>
            {aggStats.topRecordDays.map((row: { date: string; count: number }, idx: number) => (
              <tr key={`${row.date}-${idx}`}>
                <td>{row.date}</td>
                <td>{formatNumber(toNonNegativeFinite(row.count, 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </div>

      {/* Station Trajectory Isolator & Temperature Simulator */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

        {/* Station Trajectory Isolator */}
        <div className={`lg:col-span-6 border p-4 sm:p-6 rounded-3xl flex flex-col justify-between transition-colors min-w-0 ${cardBgClass}`}>
          <div>
            <div className="flex justify-between items-center mb-4 flex-wrap gap-3">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Activity className="text-blue-600 dark:text-blue-400" size={18} aria-hidden="true" /> {t('analyticsPanel7Title')}
                </h2>
                <p className={`text-xs mt-0.5 ${descTextClass}`}>{t('analyticsPanel7Subtitle')}</p>
              </div>

              <select
                aria-label={t('counterSelectAria')}
                value={selectedIsolatedCounter}
                onChange={(e) => {
                  const rawId = e.target.value;
                  if (!Object.prototype.hasOwnProperty.call(SHORT_STATION_NAMES, rawId)) return;
                  setSelectedIsolatedCounter(rawId);
                  setFilterAnnouncement(`${t('analyticsPanel7Title')}: ${rawId}`);
                  trackEvent('analytics_interact', {
                    action: 'station_isolator',
                    filter_value: rawId,
                  });
                }}
                className={`px-3 py-1.5 min-h-[32px] text-xs font-bold rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 cursor-pointer border max-w-full ${isDark ? 'bg-black/80 border-white/20 text-emerald-300' : 'bg-slate-100 border-slate-300 text-emerald-800'}`}
              >
                {SHORT_STATION_IDS.map(cId => (
                  <option key={cId} value={cId}>{SHORT_STATION_NAMES[cId]}</option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-4 p-4 rounded-2xl border bg-slate-100/50 dark:bg-white/5 border-slate-200 dark:border-white/10 mb-4">
              <img
                src={photoInfo?.photo || `/images/counters/${selectedIsolatedCounter}.webp`}
                alt={`${t('counterStationPhoto')}: ${SHORT_STATION_NAMES[selectedIsolatedCounter] ?? selectedIsolatedCounter}`}
                decoding="async"
                className="w-20 h-20 rounded-xl object-cover border border-emerald-500/30 shrink-0"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    {selectedIsolatedCounter}
                  </span>
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                    {t('analyticsLiveBackfillBadge')}
                  </span>
                </div>
                <h3 className="text-sm font-bold mt-0.5 truncate">
                  {SHORT_STATION_NAMES[selectedIsolatedCounter] ?? selectedIsolatedCounter}
                </h3>
                <p className={`text-xs mt-1 tabular-nums ${descTextClass}`}>
                  {isolatedStationMeta ? localizeCorridor(isolatedStationMeta.corridor) : photoInfo?.district} •{' '}
                  {t('analyticsAverageSpeed')} <strong>{photoInfo?.speedAvg || '19.4 km/h'}</strong>
                </p>
              </div>
            </div>

            <div
              data-testid="station-isolator-metrics"
              aria-busy={stationBackfillStats.loading}
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center tabular-nums"
            >
              <div className="p-3 rounded-xl border bg-blue-500/10 border-blue-500/20">
                <p className={`text-[10px] uppercase font-bold ${labelTextClass}`}>
                  {t('analyticsLiveTodayCount')}
                </p>
                <p className="text-base font-black text-blue-600 dark:text-blue-400 mt-0.5">
                  {formatNumber(
                    toNonNegativeFinite(liveIsolatedEntry?.day_cnt, Number.NaN) > 0
                      ? toNonNegativeFinite(liveIsolatedEntry?.day_cnt, stationBackfillStats.avg30d)
                      : stationBackfillStats.avg30d
                  )}{' '}
                  {t('bikesUnit')}
                </p>
                <p className={`text-[10px] ${descTextClass}`}>
                  {t('counterPastHour')}:{' '}
                  {formatNumber(
                    toNonNegativeFinite(
                      liveIsolatedEntry?.hour_cnt,
                      Math.round(stationBackfillStats.avg30d / 11)
                    )
                  )}{' '}
                  {t('duelBikesPerHourUnit')}
                </p>
              </div>
              <div className="p-3 rounded-xl border bg-emerald-500/10 border-emerald-500/20">
                <p className={`text-[10px] uppercase font-bold ${labelTextClass}`}>
                  {t('analyticsBackfillAvg30d')}
                </p>
                <p className="text-base font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {formatNumber(stationBackfillStats.avg30d)} {t('analyticsPerDayUnit')}
                </p>
                <p className={`text-[10px] ${descTextClass}`}>
                  {t('analyticsTotal30d', { count: formatNumber(stationBackfillStats.total30d) })}
                </p>
              </div>
              <div className="p-3 rounded-xl border bg-purple-500/10 border-purple-500/20">
                <p className={`text-[10px] uppercase font-bold ${labelTextClass}`}>
                  {t('analyticsBestDay30d')}
                </p>
                <p className="text-base font-black text-purple-600 dark:text-purple-400 mt-0.5">
                  {formatNumber(stationBackfillStats.bestDayCount)} {t('bikesUnit')}
                </p>
                <p className={`text-[10px] ${descTextClass}`}>
                  {stationBackfillStats.bestDayDate} •{' '}
                  {photoInfo?.peakHour ? photoInfo.peakHour.split('(')[1]?.replace(')', '') || '08:30 AM' : '08:30 AM'}
                </p>
              </div>
            </div>
            {stationBackfillStats.error && (
              <div
                role="alert"
                aria-live="assertive"
                data-testid="station-isolator-error"
                className="mt-3 px-3 py-2 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2 flex-wrap"
              >
                <span>{t('ecoUnavailable')}</span>
                <button
                  type="button"
                  onClick={() => {
                    setFilterAnnouncement(`${t('analyticsPanel7Title')}: ${t('counterLoadingHistory')}`);
                    setBackfillRetrySeq((seq) => seq + 1);
                  }}
                  className="px-2.5 py-1 min-h-[28px] rounded-lg text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <RefreshCw size={12} aria-hidden="true" />
                  {t('errorBoundaryRetry')}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Temperature & Heatwave Sensitivity Simulator */}
        <div className={`lg:col-span-6 border p-4 sm:p-6 rounded-3xl flex flex-col justify-between transition-colors min-w-0 ${cardBgClass}`}>
          <div>
            <div className="flex justify-between items-center mb-4 flex-wrap gap-2">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Thermometer className="text-red-600 dark:text-red-400" size={18} aria-hidden="true" /> {t('analyticsTempSimTitle')}
                </h2>
                <p className={`text-xs mt-0.5 ${descTextClass}`}>{t('analyticsTempSimSubtitle')}</p>
              </div>

              <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border tabular-nums ${tempImpact.color} bg-black/5 dark:bg-white/10`}>
                {t('analyticsTempShift', { pct: tempImpact.pct })}
              </span>
            </div>

            <div className="flex items-center gap-4 p-4 rounded-2xl border bg-slate-100/50 dark:bg-white/5 border-slate-200 dark:border-white/10 my-4">
              <SunMedium size={24} className="text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <div className="flex justify-between text-xs font-bold mb-2 gap-2 flex-wrap tabular-nums">
                  <span className={labelTextClass}>
                    {t('analyticsSimulatedTempLabel', {
                      temp: simulatedTemp > 0 ? `+${simulatedTemp}` : simulatedTemp,
                    })}
                  </span>
                  <span className={descTextClass}>{t('analyticsTempRange')}</span>
                </div>
                <input
                  type="range"
                  min="-15"
                  max="55"
                  value={simulatedTemp}
                  aria-label={t('analyticsTempSimTitle')}
                  aria-valuemin={-15}
                  aria-valuemax={55}
                  aria-valuenow={clampSimulatedTemp(simulatedTemp, 21)}
                  aria-valuetext={`${simulatedTemp > 0 ? '+' : ''}${simulatedTemp}°C, ${t('analyticsTempShift', { pct: tempImpact.pct })}`}
                  onChange={(e) => setSimulatedTemp(toFiniteNumber(e.target.value, 21))}
                  onPointerUp={(e) => commitTempAnalytics(toFiniteNumber((e.target as HTMLInputElement).value, 21))}
                  onKeyUp={(e) => commitTempAnalytics(toFiniteNumber((e.target as HTMLInputElement).value, 21))}
                  onBlur={(e) => commitTempAnalytics(toFiniteNumber((e.target as HTMLInputElement).value, 21))}
                  className="w-full h-6 py-2 bg-transparent cursor-pointer accent-emerald-600"
                />
              </div>
            </div>
          </div>

          <div className="p-3 rounded-xl border bg-slate-100 dark:bg-black/30 border-slate-200 dark:border-white/10 text-center">
            <span className={`text-xs font-black ${tempImpact.color}`}>{tempImpact.badge}</span>
          </div>
        </div>

      </div>

    </div>
  );
}
