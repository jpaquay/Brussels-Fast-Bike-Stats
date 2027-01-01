import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Swords,
  ArrowLeftRight,
  Share2,
  Check,
  Trophy,
  Gauge,
  Clock,
  Activity,
  Calendar,
  Flame,
  TrendingUp
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend
} from 'recharts';
import {
  STATIONS,
  getStationById,
  isValidCounterId
} from '../data/stations';
import { computeStationMomentum } from '../services/corridorIntelligence';
import { computeSafeAxisUpperBound, formatAxisTick } from '../services/chartAxis';
import { fetchWithRetry, isAbortError } from '../services/fetchWithRetry';
import { useI18n } from '../i18n/useI18n';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { trackEvent } from '../services/analytics';
import type {
  LiveCounterMap,
  LiveCounterReading,
  StationMetadata,
  SurgeStatus
} from '../types';

export interface StationDuelModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark: boolean;
  initialStationA?: string;
  initialStationB?: string;
  liveData?: LiveCounterMap;
  onSelectStation?: (stationId: string) => void;
}

export interface DuelHistoryPoint {
  date: string;
  fullDate: string;
  countA: number;
  countB: number;
  delta: number;
}

export interface DuelMetricComparison {
  valueA: number;
  valueB: number;
  delta: number;
  deltaPct: number;
  winner: 'A' | 'B' | 'tie';
}

export interface DuelSummary {
  day: DuelMetricComparison;
  hour: DuelMetricComparison;
  ytd: DuelMetricComparison;
  speed: DuelMetricComparison;
  peakHour: DuelMetricComparison;
  peakDay: DuelMetricComparison;
  surgeA: SurgeStatus;
  surgeB: SurgeStatus;
  momentumPctA: number;
  momentumPctB: number;
}

const DEFAULT_STATION_A = 'CB1142';
const DEFAULT_STATION_B = 'CB1101';

function normalizeCounterId(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

function safeNonNegativeFinite(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : fallback;
}

function fallbackExecCopy(text: string): boolean {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return false;
  }
  const prevFocused = (document.activeElement ?? null) as (HTMLElement & { isConnected?: boolean }) | null;
  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.setAttribute('aria-hidden', 'true');
    textarea.setAttribute('tabindex', '-1');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select?.();
    textarea.setSelectionRange?.(0, text.length);
    const exec = (document as Document & { execCommand?: (cmd: string) => boolean }).execCommand;
    return typeof exec === 'function' ? Boolean(exec.call(document, 'copy')) : false;
  } catch {
    return false;
  } finally {
    if (textarea && textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
    if (
      prevFocused &&
      prevFocused !== document.body &&
      prevFocused !== textarea &&
      prevFocused.isConnected !== false &&
      typeof prevFocused.focus === 'function' &&
      document.activeElement !== prevFocused
    ) {
      try {
        prevFocused.focus();
      } catch {
        // Ignore focus restoration errors on detached or non-focusable nodes
      }
    }
  }
}

/**
 * Pick a deterministic default rival station that differs from `primaryId`.
 */
export function pickDefaultRivalStation(primaryId: string): string {
  const normalized = normalizeCounterId(primaryId);
  if (normalized !== DEFAULT_STATION_B && isValidCounterId(DEFAULT_STATION_B)) {
    return DEFAULT_STATION_B;
  }
  if (normalized !== DEFAULT_STATION_A && isValidCounterId(DEFAULT_STATION_A)) {
    return DEFAULT_STATION_A;
  }
  return STATIONS.find((s) => s.id !== normalized)?.id ?? STATIONS[0]?.id ?? DEFAULT_STATION_B;
}

/**
 * Parse `?compare=A,B` query string into a validated pair of canonical station IDs.
 */
export function parseCompareQueryParam(search: string): [string, string] | null {
  if (!search || typeof search !== 'string') return null;

  let query = search;
  const hashIdx = query.indexOf('#');
  if (hashIdx !== -1) {
    const beforeHash = query.slice(0, hashIdx);
    const afterHash = query.slice(hashIdx + 1);
    const hashQueryIdx = afterHash.indexOf('?');
    if (/(?:^|[?&])compare=/.test(beforeHash)) {
      query = beforeHash;
    } else if (hashQueryIdx !== -1) {
      query = afterHash.slice(hashQueryIdx + 1);
    } else {
      query = beforeHash;
    }
  } else {
    const qIdx = query.indexOf('?');
    if (
      qIdx > 0 &&
      !query.trim().startsWith('?') &&
      !/(?:^|[?&])compare=/.test(query.slice(0, qIdx))
    ) {
      query = query.slice(qIdx + 1);
    }
  }

  const trimmed = query.trim();
  if (!trimmed) return null;
  const params = new URLSearchParams(trimmed.startsWith('?') ? trimmed.slice(1) : trimmed);
  const raw = params.get('compare');
  if (!raw) return null;

  const parts = raw
    .split(',')
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean);

  if (parts.length < 2) return null;
  const [a, b] = parts;
  if (!isValidCounterId(a) || !isValidCounterId(b)) return null;
  if (a === b) return [a, pickDefaultRivalStation(a)];
  return [a, b];
}

/**
 * Build a shareable URL containing `?compare=A,B`.
 */
export function buildCompareShareUrl(
  stationA: string,
  stationB: string,
  currentHref?: string
): string {
  const normA = typeof stationA === 'string' ? stationA.trim().toUpperCase() : '';
  const normB = typeof stationB === 'string' ? stationB.trim().toUpperCase() : '';
  const safeA = isValidCounterId(normA) ? normA : DEFAULT_STATION_A;
  const safeB =
    isValidCounterId(normB) && normB !== safeA
      ? normB
      : pickDefaultRivalStation(safeA);

  const fallbackOrigin =
    typeof window !== 'undefined' && window.location?.href
      ? window.location.href
      : 'https://fb.netdev.be/hotspots';

  const rawHref = currentHref ?? fallbackOrigin;
  const trimmedHref = typeof rawHref === 'string' ? rawHref.trim() : '';
  if (
    !trimmedHref ||
    /[\u0000-\u001f\u007f-\u009f]/.test(trimmedHref) ||
    !/^https?:\/\//i.test(trimmedHref)
  ) {
    return `?compare=${encodeURIComponent(`${safeA},${safeB}`)}`;
  }
  try {
    const url = new URL(trimmedHref);
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username ||
      url.password ||
      /^https?:\/\/[^/?#]*@/i.test(trimmedHref)
    ) {
      return `?compare=${encodeURIComponent(`${safeA},${safeB}`)}`;
    }
    url.searchParams.set('compare', `${safeA},${safeB}`);
    return url.toString();
  } catch {
    return `?compare=${encodeURIComponent(`${safeA},${safeB}`)}`;
  }
}

const DUEL_TIE_EPSILON = 1e-9;

function normalizeDuelZero(value: number): number {
  return value === 0 ? 0 : value;
}

export function compareValues(valueA: number, valueB: number): DuelMetricComparison {
  const safeA = Number.isFinite(valueA) ? normalizeDuelZero(valueA) : 0;
  const safeB = Number.isFinite(valueB) ? normalizeDuelZero(valueB) : 0;
  const rawDiff = safeA - safeB;
  const diff = Number.isFinite(rawDiff)
    ? rawDiff
    : safeA > safeB
      ? Number.MAX_SAFE_INTEGER
      : -Number.MAX_SAFE_INTEGER;
  const isTie = Math.abs(diff) <= DUEL_TIE_EPSILON;
  const roundedDelta = Number.isFinite(diff * 10) ? Math.round(diff * 10) / 10 : diff;
  const delta = isTie ? 0 : normalizeDuelZero(roundedDelta);
  const rawDeltaPct = isTie
    ? 0
    : safeB > 0
      ? Math.round((diff / safeB) * 1000) / 10
      : safeB < 0
        ? Math.round((diff / Math.abs(safeB)) * 1000) / 10
        : safeA > 0
          ? 100
          : -100;
  const deltaPct = Number.isFinite(rawDeltaPct) ? normalizeDuelZero(rawDeltaPct) : 0;
  const winner: 'A' | 'B' | 'tie' = isTie ? 'tie' : diff > 0 ? 'A' : 'B';

  return { valueA: safeA, valueB: safeB, delta, deltaPct, winner };
}

export function resolveLiveReading(
  station: StationMetadata | null | undefined,
  reading?: LiveCounterReading | null
): Required<Pick<LiveCounterReading, 'day_cnt' | 'hour_cnt' | 'year_cnt'>> & {
  cnt_time?: string;
} {
  const fallbackDay = Math.round(safeNonNegativeFinite(station?.peakDayBikes));
  const fallbackHour = Math.round(safeNonNegativeFinite(station?.peakHourBikes));
  const day_cnt =
    typeof reading?.day_cnt === 'number' && Number.isFinite(reading.day_cnt)
      ? Math.max(0, Math.round(reading.day_cnt))
      : fallbackDay;
  const hour_cnt =
    typeof reading?.hour_cnt === 'number' && Number.isFinite(reading.hour_cnt)
      ? Math.max(0, Math.round(reading.hour_cnt))
      : fallbackHour;
  const year_cnt =
    typeof reading?.year_cnt === 'number' && Number.isFinite(reading.year_cnt)
      ? Math.max(0, Math.round(reading.year_cnt))
      : Math.round(fallbackDay * 185);

  return {
    day_cnt,
    hour_cnt,
    year_cnt,
    cnt_time: typeof reading?.cnt_time === 'string' ? reading.cnt_time : undefined
  };
}

/**
 * Compute full head-to-head comparison metrics between two stations.
 */
export function computeDuelSummary(
  stationA: StationMetadata,
  stationB: StationMetadata,
  liveA?: LiveCounterReading | null,
  liveB?: LiveCounterReading | null,
  asOfDate?: Date
): DuelSummary {
  const safeStationA = stationA ?? STATIONS[0];
  const safeStationB = stationB ?? STATIONS[1] ?? STATIONS[0];
  const resolvedA = resolveLiveReading(safeStationA, liveA);
  const resolvedB = resolveLiveReading(safeStationB, liveB);

  const momentumA = computeStationMomentum(safeStationA, resolvedA, { asOfDate });
  const momentumB = computeStationMomentum(safeStationB, resolvedB, { asOfDate });

  return {
    day: compareValues(resolvedA.day_cnt, resolvedB.day_cnt),
    hour: compareValues(resolvedA.hour_cnt, resolvedB.hour_cnt),
    ytd: compareValues(resolvedA.year_cnt, resolvedB.year_cnt),
    speed: compareValues(
      safeNonNegativeFinite(safeStationA?.avgSpeedKmh),
      safeNonNegativeFinite(safeStationB?.avgSpeedKmh)
    ),
    peakHour: compareValues(
      safeNonNegativeFinite(safeStationA?.peakHourBikes),
      safeNonNegativeFinite(safeStationB?.peakHourBikes)
    ),
    peakDay: compareValues(
      safeNonNegativeFinite(safeStationA?.peakDayBikes),
      safeNonNegativeFinite(safeStationB?.peakDayBikes)
    ),
    surgeA: momentumA.status,
    surgeB: momentumB.status,
    momentumPctA: momentumA.compositeDeltaPct,
    momentumPctB: momentumB.compositeDeltaPct
  };
}

const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_PREFIX_RE.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function extractDailyMap(raw: unknown): Record<string, number> {
  const record = raw as Record<string, unknown> | null | undefined;
  const payload = record?.data ?? record?.history ?? raw;
  const entries = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? Object.values(payload as Record<string, unknown>)
      : [];

  const map: Record<string, number> = Object.create(null);
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const rawDate = item.count_date ?? item.date ?? item.day ?? item.cnt_date;
    if (typeof rawDate !== 'string' && typeof rawDate !== 'number') continue;
    const dateStr = String(rawDate).trim().replace(/\//g, '-').slice(0, 10);
    if (!isValidIsoCalendarDate(dateStr)) continue;
    const cnt =
      typeof item.count === 'number' && Number.isFinite(item.count)
        ? item.count
        : typeof item.cnt === 'number' && Number.isFinite(item.cnt)
          ? item.cnt
          : typeof item.value === 'number' && Number.isFinite(item.value)
            ? item.value
            : Number.NaN;
    if (Number.isFinite(cnt)) {
      const current = map[dateStr] || 0;
      const next = current + Math.max(0, Math.round(cnt));
      map[dateStr] = Number.isFinite(next) ? next : current;
    }
  }
  return map;
}

/**
 * Align two station historical payloads onto a unified chronological 30-day series.
 */
export function mergeDualHistorySeries(
  rawA: unknown,
  rawB: unknown
): DuelHistoryPoint[] {
  const mapA = extractDailyMap(rawA);
  const mapB = extractDailyMap(rawB);
  const allDates = Array.from(new Set([...Object.keys(mapA), ...Object.keys(mapB)])).sort();

  return allDates.map((fullDate) => {
    const countA = mapA[fullDate] ?? 0;
    const countB = mapB[fullDate] ?? 0;
    return {
      date: fullDate.length >= 10 ? fullDate.slice(5) : fullDate,
      fullDate,
      countA,
      countB,
      delta: countA - countB
    };
  });
}

function buildFallbackSeries(
  stationA: StationMetadata,
  stationB: StationMetadata,
  days = 30
): DuelHistoryPoint[] {
  const today = new Date();
  const points: DuelHistoryPoint[] = [];

  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    const fullDate = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    const weekendFactor = dow === 0 || dow === 6 ? 0.56 : 1.0;
    const waveA = 0.88 + 0.16 * Math.sin(i * 0.45);
    const waveB = 0.88 + 0.16 * Math.cos(i * 0.42 + 0.6);

    const baseA = Number.isFinite(stationA.peakDayBikes) ? Math.max(0, stationA.peakDayBikes) : 0;
    const baseB = Number.isFinite(stationB.peakDayBikes) ? Math.max(0, stationB.peakDayBikes) : 0;
    const countA = Math.round(baseA * 0.78 * weekendFactor * waveA);
    const countB = Math.round(baseB * 0.78 * weekendFactor * waveB);

    points.push({
      date: fullDate.slice(5),
      fullDate,
      countA,
      countB,
      delta: countA - countB
    });
  }
  return points;
}

function formatDateParam(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function getSurgeBadgeClasses(status: SurgeStatus): string {
  switch (status) {
    case 'surge':
      return 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/40';
    case 'elevated':
      return 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40';
    case 'quiet':
      return 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/40';
    default:
      return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
  }
}

const DUEL_CHART_MARGIN = { top: 10, right: 12, left: -12, bottom: 0 };
const DUEL_LEGEND_STYLE = { fontSize: '12px' };
const DUEL_CORRIDOR_COLORS: Readonly<Record<string, string>> = {
  'eu-quarter': '#2563eb',
  'canal-axis': '#0891b2',
  pentagon: '#7c3aed',
  'sonian-forest': '#059669',
  'ixelles-ulb': '#d97706',
};
const DEFAULT_CORRIDOR_COLOR = '#dc2626';

export function StationDuelModal({
  isOpen,
  onClose,
  isDark,
  initialStationA,
  initialStationB,
  liveData,
  onSelectStation
}: StationDuelModalProps) {
  const { t, formatNumber, localizeCorridor, localizeCommune, localizeMomentum } = useI18n();

  const normInitA = normalizeCounterId(initialStationA);
  const normInitB = normalizeCounterId(initialStationB);
  const safeInitA =
    normInitA && isValidCounterId(normInitA)
      ? normInitA
      : DEFAULT_STATION_A;
  const safeInitB =
    normInitB &&
    isValidCounterId(normInitB) &&
    normInitB !== safeInitA
      ? normInitB
      : pickDefaultRivalStation(safeInitA);

  const [stationAId, setStationAId] = useState<string>(safeInitA);
  const [stationBId, setStationBId] = useState<string>(safeInitB);
  const [fetchedLiveData, setFetchedLiveData] = useState<LiveCounterMap>({});
  const [historySeries, setHistorySeries] = useState<DuelHistoryPoint[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);
  const [copiedShare, setCopiedShare] = useState<boolean>(false);
  const [copyFailed, setCopyFailed] = useState<boolean>(false);
  const [selectionAnnouncement, setSelectionAnnouncement] = useState<string>('');

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isOpenRef = useRef<boolean>(isOpen);
  const isMountedRef = useRef<boolean>(true);
  const copySessionRef = useRef<number>(0);
  const copyRequestIdRef = useRef<number>(0);
  isOpenRef.current = isOpen;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      copySessionRef.current += 1;
    };
  }, []);

  useEffect(() => {
    copySessionRef.current += 1;
    if (!isOpen) {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopiedShare(false);
      setCopyFailed(false);
      setSelectionAnnouncement('');
    }
    return () => {
      copySessionRef.current += 1;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [isOpen]);

  const formatSigned = (value: number, suffix = ''): string => {
    const safe = Number.isFinite(value) ? normalizeDuelZero(value) : 0;
    const sign = safe > 0 ? '+' : '';
    return `${sign}${formatNumber(safe)}${suffix}`;
  };

  // Sync initial props whenever modal opens with new targets
  useEffect(() => {
    if (!isOpen) return;
    const rawA = normalizeCounterId(initialStationA);
    const rawB = normalizeCounterId(initialStationB);
    const nextA =
      rawA && isValidCounterId(rawA)
        ? rawA
        : DEFAULT_STATION_A;
    const nextB =
      rawB &&
      isValidCounterId(rawB) &&
      rawB !== nextA
        ? rawB
        : pickDefaultRivalStation(nextA);
    setStationAId(nextA);
    setStationBId(nextB);
  }, [isOpen, initialStationA, initialStationB]);

  // Focus trap, Escape key & initial focus restoration for accessibility
  useFocusTrap({ isOpen, containerRef: dialogRef, onClose });

  // Clear stale copy/fallback state when switching station pairs
  useEffect(() => {
    copySessionRef.current += 1;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopiedShare(false);
    setCopyFailed(false);
  }, [stationAId, stationBId]);

  // Keep `?compare=A,B` reflected in browser URL while open
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    try {
      const nextUrl = buildCompareShareUrl(stationAId, stationBId, window.location.href);
      window.history.replaceState(null, '', nextUrl);
    } catch {
      // Ignore history errors in sandboxed iframes
    }
  }, [isOpen, stationAId, stationBId]);

  // Fetch live data whenever either active station is missing (or nullish) from parent-supplied liveData
  useEffect(() => {
    const hasA = Boolean(
      liveData &&
        Object.prototype.hasOwnProperty.call(liveData, stationAId) &&
        liveData[stationAId] != null &&
        typeof liveData[stationAId] === 'object'
    );
    const hasB = Boolean(
      liveData &&
        Object.prototype.hasOwnProperty.call(liveData, stationBId) &&
        liveData[stationBId] != null &&
        typeof liveData[stationBId] === 'object'
    );
    if (!isOpen || (hasA && hasB)) return;
    const controller = new AbortController();
    fetchWithRetry('/api/bike-data', { signal: controller.signal }, { retries: 1 })
      .then((res) => (res?.ok ? res.json() : null))
      .then((payload) => {
        if (controller.signal.aborted) return;
        if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
          const obj = payload as Record<string, unknown>;
          const candidate = Object.prototype.hasOwnProperty.call(obj, 'data') ? obj.data : obj;
          if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
            setFetchedLiveData(candidate as LiveCounterMap);
          }
        }
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        // Fallback baselines used automatically
      });
    return () => controller.abort();
  }, [isOpen, liveData, stationAId, stationBId]);

  const stationA = useMemo(
    () => getStationById(stationAId) ?? STATIONS[0],
    [stationAId]
  );
  const stationB = useMemo(
    () => getStationById(stationBId) ?? STATIONS[1] ?? STATIONS[0],
    [stationBId]
  );

  // Fetch 30-day history for both stations in parallel
  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 30);
    const startParam = formatDateParam(start);
    const endParam = formatDateParam(end);

    setIsLoadingHistory(true);
    Promise.all([
      fetchWithRetry(
        `/api/bike-history-query?featureID=${encodeURIComponent(stationA.id)}&startDate=${startParam}&endDate=${endParam}`,
        { signal: controller.signal },
        { retries: 1 }
      ).then((r) => (r?.ok ? r.json() : null)),
      fetchWithRetry(
        `/api/bike-history-query?featureID=${encodeURIComponent(stationB.id)}&startDate=${startParam}&endDate=${endParam}`,
        { signal: controller.signal },
        { retries: 1 }
      ).then((r) => (r?.ok ? r.json() : null))
    ])
      .then(([rawA, rawB]) => {
        if (controller.signal.aborted) return;
        const merged = mergeDualHistorySeries(rawA, rawB);
        if (merged.length > 0) {
          setHistorySeries(merged);
        } else {
          setHistorySeries(buildFallbackSeries(stationA, stationB));
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setHistorySeries(buildFallbackSeries(stationA, stationB));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingHistory(false);
        }
      });

    return () => controller.abort();
  }, [isOpen, stationA, stationB]);

  const effectiveLiveData = useMemo<LiveCounterMap>(() => {
    const merged: LiveCounterMap = { ...fetchedLiveData };
    if (liveData && typeof liveData === 'object' && !Array.isArray(liveData)) {
      for (const key of Object.keys(liveData)) {
        if (Object.prototype.hasOwnProperty.call(liveData, key)) {
          merged[key] = liveData[key];
        }
      }
    }
    return merged;
  }, [fetchedLiveData, liveData]);

  const summary = useMemo(
    () =>
      computeDuelSummary(
        stationA,
        stationB,
        effectiveLiveData?.[stationA.id],
        effectiveLiveData?.[stationB.id]
      ),
    [stationA, stationB, effectiveLiveData]
  );

  const periodTotals = useMemo(() => {
    const totalA = historySeries.reduce((sum, pt) => {
      const next = sum + (Number.isFinite(pt.countA) ? pt.countA : 0);
      return Number.isFinite(next) ? next : sum;
    }, 0);
    const totalB = historySeries.reduce((sum, pt) => {
      const next = sum + (Number.isFinite(pt.countB) ? pt.countB : 0);
      return Number.isFinite(next) ? next : sum;
    }, 0);
    const days = Math.max(1, historySeries.length);
    return {
      totalA,
      totalB,
      avgA: Math.round(totalA / days),
      avgB: Math.round(totalB / days),
      delta: totalA - totalB
    };
  }, [historySeries]);

  const shareUrl = useMemo(
    () => buildCompareShareUrl(stationA.id, stationB.id),
    [stationA.id, stationB.id]
  );

  const chartTheme = useMemo(
    () => ({
      gridStroke: isDark ? '#334155' : '#e2e8f0',
      axisStroke: isDark ? '#cbd5e1' : '#475569',
      tooltipStyle: {
        backgroundColor: isDark ? '#0f172a' : '#ffffff',
        borderColor: isDark ? '#1e293b' : '#cbd5e1',
        color: isDark ? '#f8fafc' : '#0f172a',
        borderRadius: '10px',
        fontSize: '12px',
      },
    }),
    [isDark]
  );

  const handleCopyShareLink = async () => {
    const session = copySessionRef.current;
    const copyRequestId = ++copyRequestIdRef.current;
    trackEvent('station_duel', {
      station_id: stationA.id,
      compare_station_id: stationB.id,
      action: 'share_link'
    });
    let didCopy = false;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
        await navigator.clipboard.writeText(shareUrl);
        didCopy = true;
      }
    } catch {
      didCopy = false;
    }

    if (
      !isMountedRef.current ||
      !isOpenRef.current ||
      copySessionRef.current !== session ||
      copyRequestIdRef.current !== copyRequestId
    ) {
      return;
    }

    if (!didCopy) {
      didCopy = fallbackExecCopy(shareUrl);
    }

    if (
      !isMountedRef.current ||
      !isOpenRef.current ||
      copySessionRef.current !== session ||
      copyRequestIdRef.current !== copyRequestId
    ) {
      return;
    }

    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }

    if (didCopy) {
      setCopiedShare(true);
      setCopyFailed(false);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        if (isMountedRef.current && copySessionRef.current === session) {
          setCopiedShare(false);
        }
      }, 2200);
    } else {
      setCopiedShare(false);
      setCopyFailed(true);
    }
  };

  const handleSwap = () => {
    const nextA = stationB.id;
    const nextB = stationA.id;
    setStationAId(nextA);
    setStationBId(nextB);
    setSelectionAnnouncement(`${nextA} ${t('mapVsLabel')} ${nextB}`);
    trackEvent('station_duel', {
      station_id: nextA,
      compare_station_id: nextB,
      action: 'swap'
    });
  };

  const surfaceClass = isDark
    ? 'bg-[#0b1220] border-white/10 text-white'
    : 'bg-white border-slate-200 text-slate-900 shadow-2xl';
  const subCardClass = isDark
    ? 'bg-white/5 border-white/10'
    : 'bg-slate-50 border-slate-200';

  const daySum = summary.day.valueA + summary.day.valueB;
  const sharePctA =
    Number.isFinite(daySum) && daySum > 0
      ? Math.round((summary.day.valueA / daySum) * 100)
      : 50;
  const sharePctB = 100 - sharePctA;

  const corridorColorA = Object.prototype.hasOwnProperty.call(DUEL_CORRIDOR_COLORS, stationA.corridor)
    ? DUEL_CORRIDOR_COLORS[stationA.corridor]
    : DEFAULT_CORRIDOR_COLOR;
  const corridorColorB = Object.prototype.hasOwnProperty.call(DUEL_CORRIDOR_COLORS, stationB.corridor)
    ? DUEL_CORRIDOR_COLORS[stationB.corridor]
    : DEFAULT_CORRIDOR_COLOR;

  const renderWinnerLabel = (winner: 'A' | 'B' | 'tie') => {
    if (winner === 'tie') return t('duelTie');
    return t('duelWinner', { id: winner === 'A' ? stationA.id : stationB.id });
  };

  const duelYAxisMax = useMemo(
    () =>
      computeSafeAxisUpperBound(
        historySeries.flatMap((pt) => [pt.countA, pt.countB]),
        { minMax: 100 }
      ),
    [historySeries]
  );

  const liveAnnouncement = copiedShare
    ? t('duelCopiedLink')
    : copyFailed
      ? shareUrl
      : isLoadingHistory
        ? t('duelLoadingHistory', {
            stationA: stationA.id,
            stationB: stationB.id
          })
        : selectionAnnouncement;

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-black/70 backdrop-blur-md z-[60] flex items-center justify-center p-4"
      onClick={(e) => {
        if (!e || e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="station-duel-title"
        aria-describedby="station-duel-subtitle"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-5xl max-h-[92vh] rounded-3xl border p-5 sm:p-6 flex flex-col overflow-y-auto custom-scrollbar outline-none ${surfaceClass}`}
      >
            <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
              {liveAnnouncement}
            </div>
            {/* Header */}
            <div className="flex flex-wrap justify-between items-start gap-3 pb-4 border-b border-slate-500/20">
              <div className="flex items-center gap-2.5">
                <span className="p-2 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                  <Swords size={20} aria-hidden="true" />
                </span>
                <div>
                  <h2 id="station-duel-title" className="text-xl font-black tracking-tight">
                    {t('duelTitle')}
                  </h2>
                  <p id="station-duel-subtitle" className="text-xs text-slate-600 dark:text-slate-300">{t('duelSubtitle')}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyShareLink}
                  aria-describedby={copyFailed ? 'duel-copy-fallback' : undefined}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all cursor-pointer ${
                    copiedShare
                      ? 'bg-emerald-700 text-white border-emerald-700 shadow-md'
                      : copyFailed
                        ? isDark
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25'
                          : 'bg-amber-50 border-amber-400 text-amber-900 hover:bg-amber-100'
                        : isDark
                          ? 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200'
                          : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-800'
                  }`}
                  title={shareUrl}
                >
                  {copiedShare ? <Check size={14} aria-hidden="true" /> : <Share2 size={14} aria-hidden="true" />}
                  {copiedShare
                    ? t('duelCopiedLink')
                    : t('duelShareLink', { pair: `${stationA.id},${stationB.id}` })}
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('duelCloseAria')}
                  aria-keyshortcuts="Escape"
                  className={`p-2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-white/10 hover:bg-white/20 text-white'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>
            </div>
            {copyFailed && (
              <p
                id="duel-copy-fallback"
                data-testid="duel-copy-fallback"
                role="note"
                tabIndex={0}
                aria-label={t('duelShareLink', { pair: `${stationA.id},${stationB.id}` })}
                className={`mt-3 px-3 py-2 rounded-xl text-xs font-mono break-all select-all border focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  isDark
                    ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
                }`}
              >
                {shareUrl}
              </p>
            )}

            {/* Station A vs Station B Selector Bar */}
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-center my-5">
              {/* Station A Picker */}
              <div className={`p-3.5 rounded-2xl border-2 border-emerald-500/50 ${subCardClass}`}>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                    {t('duelStationALabel')}
                  </span>
                  <span
                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border tabular-nums ${getSurgeBadgeClasses(summary.surgeA)}`}
                  >
                    {localizeMomentum(summary.surgeA)} ({formatSigned(summary.momentumPctA, '%')})
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <img
                    src={stationA.photo}
                    alt={stationA.id}
                    decoding="async"
                    className="w-11 h-11 rounded-xl object-cover border border-emerald-500/40 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <select
                      aria-label={t('duelSelectStationAAria')}
                      value={stationA.id}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        if (!isValidCounterId(nextId)) return;
                        const nextB = nextId === stationB.id ? stationA.id : stationB.id;
                        setStationAId(nextId);
                        if (nextB !== stationB.id) {
                          setStationBId(nextB);
                        }
                        setSelectionAnnouncement(`${nextId} ${t('mapVsLabel')} ${nextB}`);
                        trackEvent('station_duel', {
                          station_id: nextId,
                          compare_station_id: nextB,
                          action: 'select_station_a'
                        });
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-xl text-xs font-bold border focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 cursor-pointer ${
                        isDark
                          ? 'bg-black/70 border-emerald-500/40 text-emerald-300'
                          : 'bg-white border-emerald-500 text-emerald-900'
                      }`}
                    >
                      {STATIONS.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.shortLabel}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-2 mt-1.5 text-[11px] text-slate-600 dark:text-slate-300 truncate">
                      <span
                        aria-hidden="true"
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: corridorColorA }}
                      />
                      <span className="truncate">
                        {localizeCorridor(stationA.corridor)} • {localizeCommune(stationA.commune)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Swap Button */}
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={handleSwap}
                  aria-label={t('duelSwapAria')}
                  className={`p-3 min-w-[40px] min-h-[40px] rounded-2xl border transition-all cursor-pointer ${
                    isDark
                      ? 'bg-white/5 hover:bg-white/15 border-white/10 text-slate-200'
                      : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                  }`}
                  title={t('duelSwapTitle')}
                >
                  <ArrowLeftRight size={18} aria-hidden="true" />
                </button>
              </div>

              {/* Station B Picker */}
              <div className={`p-3.5 rounded-2xl border-2 border-blue-500/50 ${subCardClass}`}>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-blue-700 dark:text-blue-400">
                    {t('duelStationBLabel')}
                  </span>
                  <span
                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border tabular-nums ${getSurgeBadgeClasses(summary.surgeB)}`}
                  >
                    {localizeMomentum(summary.surgeB)} ({formatSigned(summary.momentumPctB, '%')})
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <img
                    src={stationB.photo}
                    alt={stationB.id}
                    decoding="async"
                    className="w-11 h-11 rounded-xl object-cover border border-blue-500/40 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <select
                      aria-label={t('duelSelectStationBAria')}
                      value={stationB.id}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        if (!isValidCounterId(nextId)) return;
                        const nextA = nextId === stationA.id ? stationB.id : stationA.id;
                        setStationBId(nextId);
                        if (nextA !== stationA.id) {
                          setStationAId(nextA);
                        }
                        setSelectionAnnouncement(`${nextA} ${t('mapVsLabel')} ${nextId}`);
                        trackEvent('station_duel', {
                          station_id: nextA,
                          compare_station_id: nextId,
                          action: 'select_station_b'
                        });
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-xl text-xs font-bold border focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 cursor-pointer ${
                        isDark
                          ? 'bg-black/70 border-blue-500/40 text-blue-300'
                          : 'bg-white border-blue-500 text-blue-900'
                      }`}
                    >
                      {STATIONS.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.shortLabel}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-2 mt-1.5 text-[11px] text-slate-600 dark:text-slate-300 truncate">
                      <span
                        aria-hidden="true"
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: corridorColorB }}
                      />
                      <span className="truncate">
                        {localizeCorridor(stationB.corridor)} • {localizeCommune(stationB.commune)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Live Flow Delta Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-5">
              {[
                {
                  label: t('duelTodayFlow'),
                  icon: <Activity size={14} className="text-emerald-700 dark:text-emerald-400" aria-hidden="true" />,
                  metric: summary.day,
                  unit: t('bikesUnit')
                },
                {
                  label: t('duelPastHourFlow'),
                  icon: <Flame size={14} className="text-amber-700 dark:text-amber-400" aria-hidden="true" />,
                  metric: summary.hour,
                  unit: t('duelBikesPerHourUnit')
                },
                {
                  label: t('duelYtdCumulative'),
                  icon: <TrendingUp size={14} className="text-blue-700 dark:text-blue-400" aria-hidden="true" />,
                  metric: summary.ytd,
                  unit: t('bikesUnit')
                }
              ].map(({ label, icon, metric, unit }) => (
                <div key={label} className={`p-4 rounded-2xl border ${subCardClass}`}>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                      {icon} {label}
                    </span>
                    <span
                      className={`text-[10px] font-mono tabular-nums font-bold px-2 py-0.5 rounded-full ${
                        metric.delta > 0
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                          : metric.delta < 0
                            ? 'bg-blue-500/15 text-blue-700 dark:text-blue-400'
                            : 'bg-slate-500/15 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {formatSigned(metric.deltaPct, '%')}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 items-end tabular-nums">
                    <div>
                      <p className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                        {stationA.id}
                      </p>
                      <p className="text-xl font-black text-emerald-700 dark:text-emerald-400">
                        {formatNumber(metric.valueA)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] font-mono text-blue-700 dark:text-blue-400">
                        {stationB.id}
                      </p>
                      <p className="text-xl font-black text-blue-700 dark:text-blue-400">
                        {formatNumber(metric.valueB)}
                      </p>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-2 pt-2 border-t border-slate-500/15 flex justify-between">
                    <span>{t('duelLiveDelta')}</span>
                    <span className="font-mono tabular-nums font-bold">
                      {formatSigned(metric.delta, ` ${unit}`)}
                    </span>
                  </p>
                </div>
              ))}
            </div>

            {/* Proportional Daily Split Bar */}
            <div className={`p-3.5 rounded-2xl border mb-5 ${subCardClass}`}>
              <div className="flex justify-between text-xs font-bold mb-1.5 tabular-nums">
                <span className="text-emerald-700 dark:text-emerald-400">
                  {t('duelCombinedShare', { id: stationA.id, pct: sharePctA })}
                </span>
                <span className="text-blue-700 dark:text-blue-400">
                  {stationB.id}: {sharePctB}%
                </span>
              </div>
              <div aria-hidden="true" className="w-full h-2.5 rounded-full overflow-hidden flex bg-slate-700/30">
                <div
                  className="bg-emerald-500 h-full transition-all duration-500"
                  style={{ width: `${sharePctA}%` }}
                />
                <div
                  className="bg-blue-500 h-full transition-all duration-500"
                  style={{ width: `${sharePctB}%` }}
                />
              </div>
            </div>

            {/* 30-Day Dual Recharts Overlay */}
            <div className={`p-4 rounded-2xl border mb-5 ${subCardClass}`}>
              <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Calendar size={16} className="text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  {t('duelHistoryTitle')}
                </h3>
                <div className="flex items-center gap-3 text-xs font-mono tabular-nums flex-wrap">
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                    {stationA.id}: {formatNumber(periodTotals.totalA)} ({formatNumber(periodTotals.avgA)}
                    {t('duelPerDaySuffix')})
                  </span>
                  <span className="text-slate-600 dark:text-slate-400">{t('mapVsLabel')}</span>
                  <span className="text-blue-700 dark:text-blue-400 font-bold">
                    {stationB.id}: {formatNumber(periodTotals.totalB)} ({formatNumber(periodTotals.avgB)}
                    {t('duelPerDaySuffix')})
                  </span>
                </div>
              </div>

              <div
                className="h-[250px] w-full"
                role="region"
                aria-label={`${t('duelHistoryTitle')} (${stationA.id} vs ${stationB.id})`}
              >
                {isLoadingHistory ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="h-full flex items-center justify-center text-sm text-slate-600 dark:text-slate-300 animate-pulse"
                  >
                    {t('duelLoadingHistory', {
                      stationA: stationA.id,
                      stationB: stationB.id
                    })}
                  </div>
                ) : historySeries.length === 0 ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="h-full flex items-center justify-center text-xs text-slate-600 dark:text-slate-300 rounded-xl border border-dashed border-slate-500/25"
                  >
                    {t('ecoUnavailable')}
                  </div>
                ) : (
                  <>
                    <ResponsiveContainer width="100%" height={240}>
                      <AreaChart
                        data={historySeries}
                        margin={DUEL_CHART_MARGIN}
                      >
                        <defs>
                          <linearGradient id="duelFillA" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                            <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                          </linearGradient>
                          <linearGradient id="duelFillB" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3} />
                            <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke={chartTheme.gridStroke}
                        />
                        <XAxis
                          dataKey="date"
                          stroke={chartTheme.axisStroke}
                          fontSize={10}
                        />
                        <YAxis
                          stroke={chartTheme.axisStroke}
                          fontSize={10}
                          domain={[0, duelYAxisMax]}
                          tickFormatter={formatAxisTick}
                        />
                        <Tooltip
                          contentStyle={chartTheme.tooltipStyle}
                          formatter={(val: unknown, name: unknown) => {
                            const n = Number(val);
                            return [
                              `${formatNumber(Number.isFinite(n) ? n : 0)} ${t('bikesUnit')}`,
                              String(name)
                            ];
                          }}
                        />
                        <Legend wrapperStyle={DUEL_LEGEND_STYLE} />
                        <Area
                          type="monotone"
                          dataKey="countA"
                          name={`${stationA.id} (${localizeCommune(stationA.commune)})`}
                          stroke="#10b981"
                          strokeWidth={2.5}
                          fill="url(#duelFillA)"
                          dot={historySeries.length === 1 ? { r: 4, fill: '#10b981' } : false}
                        />
                        <Area
                          type="monotone"
                          dataKey="countB"
                          name={`${stationB.id} (${localizeCommune(stationB.commune)})`}
                          stroke="#3b82f6"
                          strokeWidth={2.5}
                          fill="url(#duelFillB)"
                          dot={historySeries.length === 1 ? { r: 4, fill: '#3b82f6' } : false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                    <table className="sr-only">
                      <caption>{t('a11yChartDataSummary')}: {stationA.id} vs {stationB.id}</caption>
                      <thead>
                        <tr>
                          <th scope="col">{t('a11yDateColumn')}</th>
                          <th scope="col">{stationA.id}</th>
                          <th scope="col">{stationB.id}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {historySeries.map((pt) => (
                          <tr key={pt.fullDate}>
                            <td>{pt.fullDate}</td>
                            <td>{formatNumber(pt.countA)}</td>
                            <td>{formatNumber(pt.countB)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}
              </div>
            </div>

            {/* Speed & Peak-Hour Showdown */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Avg Speed Showdown */}
              <div className={`p-4 rounded-2xl border ${subCardClass}`}>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                    <Gauge size={14} className="text-amber-700 dark:text-amber-400" aria-hidden="true" /> {t('duelSpeedShowdown')}
                  </span>
                  <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1">
                    {summary.speed.winner !== 'tie' && <Trophy size={11} aria-hidden="true" />}
                    {renderWinnerLabel(summary.speed.winner)}
                  </span>
                </div>
                <div className="flex justify-between items-baseline tabular-nums">
                  <span className="text-lg font-black text-emerald-700 dark:text-emerald-400">
                    {stationA.speedAvgLabel}
                  </span>
                  <span className="text-xs text-slate-600 dark:text-slate-400 font-mono">
                    {formatSigned(summary.speed.delta, ' km/h')}
                  </span>
                  <span className="text-lg font-black text-blue-700 dark:text-blue-400">
                    {stationB.speedAvgLabel}
                  </span>
                </div>
              </div>

              {/* Peak Hour Showdown */}
              <div className={`p-4 rounded-2xl border ${subCardClass}`}>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                    <Clock size={14} className="text-purple-700 dark:text-purple-400" aria-hidden="true" /> {t('duelPeakHourShowdown')}
                  </span>
                  <span className="text-[10px] font-bold text-purple-700 dark:text-purple-400 flex items-center gap-1">
                    {summary.peakHour.winner !== 'tie' && <Trophy size={11} aria-hidden="true" />}
                    {renderWinnerLabel(summary.peakHour.winner)}
                  </span>
                </div>
                <div className="flex justify-between items-baseline tabular-nums">
                  <div>
                    <p className="text-base font-black text-emerald-700 dark:text-emerald-400">
                      {formatNumber(summary.peakHour.valueA)} {t('duelPerHourUnit')}
                    </p>
                    <p className="text-[10px] text-slate-600 dark:text-slate-400">{stationA.peakHourTime}</p>
                  </div>
                  <span className="text-xs text-slate-600 dark:text-slate-400 font-mono">
                    {formatSigned(summary.peakHour.delta)}
                  </span>
                  <div className="text-right">
                    <p className="text-base font-black text-blue-700 dark:text-blue-400">
                      {formatNumber(summary.peakHour.valueB)} {t('duelPerHourUnit')}
                    </p>
                    <p className="text-[10px] text-slate-600 dark:text-slate-400">{stationB.peakHourTime}</p>
                  </div>
                </div>
              </div>

              {/* Peak Day Benchmark Showdown */}
              <div className={`p-4 rounded-2xl border ${subCardClass}`}>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                    <Trophy size={14} className="text-emerald-700 dark:text-emerald-400" aria-hidden="true" /> {t('duelPeakDayBaseline')}
                  </span>
                  <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                    {summary.peakDay.winner !== 'tie' && <Trophy size={11} aria-hidden="true" />}
                    {renderWinnerLabel(summary.peakDay.winner)}
                  </span>
                </div>
                <div className="flex justify-between items-baseline tabular-nums">
                  <span className="text-lg font-black text-emerald-700 dark:text-emerald-400">
                    {formatNumber(summary.peakDay.valueA)}
                  </span>
                  <span className="text-xs text-slate-600 dark:text-slate-400 font-mono">
                    {formatSigned(summary.peakDay.delta)}
                  </span>
                  <span className="text-lg font-black text-blue-700 dark:text-blue-400">
                    {formatNumber(summary.peakDay.valueB)}
                  </span>
                </div>
                {onSelectStation && (
                  <div className="flex justify-between mt-2 pt-2 border-t border-slate-500/15 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        trackEvent('station_open', {
                          station_id: stationA.id,
                          corridor_id: stationA.corridor,
                          source_surface: 'duel'
                        });
                        onSelectStation(stationA.id);
                      }}
                      className="text-emerald-700 dark:text-emerald-400 hover:underline font-bold cursor-pointer"
                    >
                      {t('duelInspectStation', { id: stationA.id })}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        trackEvent('station_open', {
                          station_id: stationB.id,
                          corridor_id: stationB.corridor,
                          source_surface: 'duel'
                        });
                        onSelectStation(stationB.id);
                      }}
                      className="text-blue-700 dark:text-blue-400 hover:underline font-bold cursor-pointer"
                    >
                      {t('duelInspectStation', { id: stationB.id })}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="pt-4 mt-4 border-t border-slate-500/20 flex justify-between items-center gap-3">
              <span className="text-[10px] text-slate-600 dark:text-slate-300">{t('closeHint')}</span>
              <button
                type="button"
                onClick={onClose}
                aria-keyshortcuts="Escape"
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-white/10 text-white hover:bg-white/20'
                    : 'bg-slate-800 text-white hover:bg-slate-700'
                }`}
              >
                {t('closeModal')}
              </button>
            </div>
      </div>
    </div>
  );
}
