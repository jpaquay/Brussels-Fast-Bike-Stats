import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  X,
  Calendar,
  Award,
  MapPin,
  Gauge,
  Clock,
  ExternalLink,
  Download,
  Swords,
  RefreshCw
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';
import {
  STATIONS,
  CORRIDOR_MAP,
  BRUSSELS_CENTER,
  getStationById,
  isValidCoordinate
} from '../data/stations';
import { escapeCsvField } from '../services/corridorIntelligence';
import { computeSafeAxisUpperBound, formatAxisTick } from '../services/chartAxis';
import { fetchWithRetry, isAbortError } from '../services/fetchWithRetry';
import { StationDuelModal } from './StationDuelModal';
import { useI18n } from '../i18n/useI18n';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { trackEvent } from '../services/analytics';
import type { LiveCounterReading, StationMetadata } from '../types';

export interface CounterDetailsProps {
  counterId: string;
  counterMeta?: unknown;
  liveCount?: LiveCounterReading;
  onClose: () => void;
  onSelectCounter?: (counterId: string) => void;
  onCompareStation?: (counterId: string) => void;
  isDark: boolean;
}

export interface DailyHistoryRow {
  date: string;
  fullDate: string;
  count: number;
}

const COUNTER_CHART_MARGIN = { top: 10, right: 10, left: -20, bottom: 0 };
const COUNTER_BAR_RADIUS: [number, number, number, number] = [4, 4, 0, 0];
const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}$/;

const NEW_TAB_HINT_LABELS = {
  en: 'Opens in a new tab',
  fr: 'Ouvre dans un nouvel onglet',
  nl: 'Opent in een nieuw tabblad',
} as const;

/**
 * Validate that a string is a real YYYY-MM-DD calendar date (rejecting e.g. 2026-99-99 or 2026-02-31).
 */
export function isValidIsoCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_PREFIX_RE.test(value)) return false;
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

/**
 * Normalize an unknown count to a finite non-negative number, or return fallback.
 */
export function sanitizeNonNegativeCount(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value === 0 ? 0 : value;
  }
  return fallback;
}

/**
 * Serialize a station's daily historical counts into an RFC-4180 CSV with
 * spreadsheet formula-injection neutralization and CRLF line endings.
 */
export function buildStationHistoryCsv(
  station: StationMetadata,
  dailyData: readonly DailyHistoryRow[]
): string {
  const headers = [
    'station_id',
    'short_label',
    'corridor',
    'commune',
    'date',
    'daily_count'
  ] as const;

  const safeRows = Array.isArray(dailyData)
    ? dailyData.filter((row): row is DailyHistoryRow => Boolean(row && typeof row === 'object'))
    : [];

  const lines = [
    headers.map((h) => escapeCsvField(h)).join(','),
    ...safeRows.map((row) =>
      [
        station?.id ?? '',
        station?.shortLabel ?? '',
        station?.corridor ?? '',
        station?.commune ?? '',
        row.fullDate ?? '',
        row.count
      ]
        .map((cell) => escapeCsvField(cell))
        .join(',')
    )
  ];

  return `${lines.join('\r\n')}\r\n`;
}

export function CounterDetails({
  counterId,
  liveCount,
  onClose,
  onSelectCounter,
  onCompareStation,
  isDark
}: CounterDetailsProps) {
  const { t, lang, formatNumber, localizeCorridor, localizeCommune, localizeMonthFull } = useI18n();
  const newTabHint = Object.prototype.hasOwnProperty.call(NEW_TAB_HINT_LABELS, lang)
    ? NEW_TAB_HINT_LABELS[lang as keyof typeof NEW_TAB_HINT_LABELS]
    : NEW_TAB_HINT_LABELS.en;
  const newTabHintId = 'counter-details-new-tab-hint';

  const [dailyData, setDailyData] = useState<DailyHistoryRow[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [historyError, setHistoryError] = useState<boolean>(false);
  const [retrySeq, setRetrySeq] = useState<number>(0);
  const [statusAnnouncement, setStatusAnnouncement] = useState<string>('');
  const [showDuelModal, setShowDuelModal] = useState<boolean>(false);
  const [records, setRecords] = useState<{
    bestDay: { date: string | null; count: number };
    bestMonth: { monthKey: string | null; count: number };
    totalPeriod: number;
  }>({
    bestDay: { date: null, count: 0 },
    bestMonth: { monthKey: null, count: 0 },
    totalPeriod: 0
  });

  const drawerRef = useRef<HTMLDivElement | null>(null);
  const pendingRevokeRef = useRef<{ timerId: ReturnType<typeof setTimeout>; url: string } | null>(null);

  useEffect(() => {
    return () => {
      if (pendingRevokeRef.current) {
        clearTimeout(pendingRevokeRef.current.timerId);
        try {
          if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(pendingRevokeRef.current.url);
          }
        } catch {
          // Ignore revoke failures during unmount
        }
        pendingRevokeRef.current = null;
      }
    };
  }, []);

  const safeCounterId = typeof counterId === 'string' ? counterId.trim() : '';

  const station = useMemo<StationMetadata>(() => {
    const displayId = safeCounterId || 'UNKNOWN';
    return (
      (safeCounterId ? getStationById(safeCounterId) : undefined) ?? {
        id: displayId,
        shortLabel: `${displayId} — Brussels Station`,
        street: `${displayId} Brussels Station`,
        caption: `${displayId} Brussels Station`,
        photo: `/images/counters/${displayId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'UNKNOWN'}.webp`,
        postalCode: '1000',
        commune: 'Brussels-City',
        district: 'Brussels',
        corridor: 'pentagon',
        coordinates: { lat: 50.8467, lng: 4.3685 },
        avgSpeedKmh: 18.5,
        speedAvgLabel: '18.5 km/h',
        peakHourBikes: 450,
        peakHourTime: '08:30 AM',
        peakHourLabel: '450 bikes/h (08:30 AM)',
        peakDayBikes: 4100,
        peakDayLabel: '4,100 bikes'
      }
    );
  }, [safeCounterId]);

  const corridorMeta = Object.prototype.hasOwnProperty.call(CORRIDOR_MAP, station.corridor)
    ? CORRIDOR_MAP[station.corridor]
    : undefined;

  // Focus trap & Escape key management for ARIA dialog accessibility
  useFocusTrap({
    isOpen: true,
    containerRef: drawerRef,
    onClose: showDuelModal ? undefined : onClose
  });

  const formatDateStr = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');

  const [startDate, setStartDate] = useState(() => {
    const start = new Date();
    start.setDate(start.getDate() - 30);
    return formatDateStr(start);
  });
  const [endDate, setEndDate] = useState(() => formatDateStr(new Date()));
  const [activePreset, setActivePreset] = useState<'7d' | '30d' | '90d'>('30d');

  useEffect(() => {
    const controller = new AbortController();

    const fetchHistoryData = async () => {
      setIsLoading(true);
      setHistoryError(false);
      const resetToBaseline = () => {
        const safePeakDay = sanitizeNonNegativeCount(station.peakDayBikes, 0);
        const fallbackBestMonth = Number.isFinite(safePeakDay * 22) ? safePeakDay * 22 : 0;
        setDailyData([]);
        setRecords({
          bestDay: { date: null, count: safePeakDay },
          bestMonth: { monthKey: null, count: fallbackBestMonth },
          totalPeriod: 0
        });
      };
      try {
        const res = await fetchWithRetry(
          `/api/bike-history-query?featureID=${encodeURIComponent(safeCounterId)}&startDate=${startDate}&endDate=${endDate}`,
          { signal: controller.signal },
          { retries: 1 }
        );
        if (!res || res.ok === false) {
          if (!controller.signal.aborted) {
            resetToBaseline();
            setHistoryError(true);
          }
          return;
        }
        const raw = await res.json();
        if (!raw || typeof raw !== 'object') {
          if (!controller.signal.aborted) {
            resetToBaseline();
            setHistoryError(true);
          }
          return;
        }

        const rawDataObj = raw?.data || raw?.history || raw;
        const entries = Array.isArray(rawDataObj)
          ? rawDataObj
          : typeof rawDataObj === 'object' && rawDataObj !== null
            ? Object.values(rawDataObj)
            : [];

        const dayMap: Record<string, number> = Object.create(null);
        let maxDayCount = 0;
        let maxDayDate: string | null = null;
        let totalSum = 0;

        entries.forEach((item: unknown) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return;
          const record = item as Record<string, unknown>;
          const rawDate =
            record.count_date ?? record.date ?? record.day ?? record.cnt_date;
          const dateStr =
            typeof rawDate === 'string' && rawDate.trim()
              ? rawDate.trim().replace(/\//g, '-').slice(0, 10)
              : typeof rawDate === 'number' && Number.isFinite(rawDate)
                ? String(rawDate).slice(0, 10)
                : '';
          const rawCnt =
            typeof record.count === 'number' && Number.isFinite(record.count)
              ? record.count
              : typeof record.cnt === 'number' && Number.isFinite(record.cnt)
                ? record.cnt
                : typeof record.value === 'number' && Number.isFinite(record.value)
                  ? record.value
                  : 0;
          const cnt = sanitizeNonNegativeCount(rawCnt, 0);
          if (isValidIsoCalendarDate(dateStr)) {
            const nextTotal = totalSum + cnt;
            totalSum = Number.isFinite(nextTotal) ? nextTotal : totalSum;
            const nextDay = (dayMap[dateStr] || 0) + cnt;
            dayMap[dateStr] = Number.isFinite(nextDay) ? nextDay : (dayMap[dateStr] || 0);
          }
        });

        const monthSums: Record<string, number> = Object.create(null);
        const sortedDates = Object.keys(dayMap).sort();

        const dailySeries: DailyHistoryRow[] = sortedDates.map((d) => {
          const c = sanitizeNonNegativeCount(dayMap[d], 0);
          if (c > maxDayCount) {
            maxDayCount = c;
            maxDayDate = d;
          }
          const monthKey = d.slice(0, 7);
          const nextMonth = (monthSums[monthKey] || 0) + c;
          monthSums[monthKey] = Number.isFinite(nextMonth) ? nextMonth : (monthSums[monthKey] || 0);

          return { date: d.length >= 10 ? d.slice(5) : d, fullDate: d, count: c };
        });

        let bestMonthKey: string | null = null;
        let bestMonthCount = 0;
        Object.keys(monthSums).forEach((m) => {
          if (monthSums[m] > bestMonthCount) {
            bestMonthCount = monthSums[m];
            bestMonthKey = m;
          }
        });

        const safePeakDay = sanitizeNonNegativeCount(station.peakDayBikes, 0);
        const fallbackBestMonth = Number.isFinite(safePeakDay * 22) ? safePeakDay * 22 : 0;
        if (!controller.signal.aborted) {
          setDailyData(dailySeries);
          setRecords({
            bestDay: {
              date: maxDayDate,
              count: maxDayCount || safePeakDay
            },
            bestMonth: {
              monthKey: bestMonthKey,
              count: bestMonthCount || Math.round(totalSum * 0.9) || fallbackBestMonth
            },
            totalPeriod: totalSum
          });
        }
      } catch (err: unknown) {
        if (!isAbortError(err) && !controller.signal.aborted) {
          console.error('Failed to load counter history', err);
          resetToBaseline();
          setHistoryError(true);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    fetchHistoryData();
    return () => controller.abort();
  }, [safeCounterId, startDate, endDate, station.peakDayBikes, retrySeq]);

  const bestMonthDisplay = useMemo(() => {
    if (!records.bestMonth.monthKey || !/^\d{4}-\d{2}$/.test(records.bestMonth.monthKey)) {
      return t('counterSelectedPeriod');
    }
    const [y, m] = records.bestMonth.monthKey.split('-');
    const monthIdx = parseInt(m, 10) - 1;
    if (!Number.isFinite(monthIdx) || monthIdx < 0 || monthIdx > 11) {
      return t('counterSelectedPeriod');
    }
    const monthName = localizeMonthFull(monthIdx);
    return monthName ? `${monthName} ${y}` : t('counterSelectedPeriod');
  }, [records.bestMonth.monthKey, localizeMonthFull, t]);

  const counterYAxisMax = useMemo(
    () => computeSafeAxisUpperBound(dailyData.map((row) => row.count), { minMax: 100 }),
    [dailyData]
  );

  const chartTheme = useMemo(
    () => ({
      gridStroke: isDark ? '#334155' : '#e2e8f0',
      axisStroke: isDark ? '#cbd5e1' : '#475569',
      tooltipStyle: {
        backgroundColor: isDark ? '#0f172a' : '#ffffff',
        borderColor: isDark ? '#1e293b' : '#cbd5e1',
        color: isDark ? '#f8fafc' : '#0f172a',
        borderRadius: '8px',
      },
    }),
    [isDark]
  );

  const handlePresetChange = (preset: '7d' | '30d' | '90d') => {
    setActivePreset(preset);
    const end = new Date();
    const start = new Date();
    const days = preset === '7d' ? 7 : preset === '30d' ? 30 : 90;
    start.setDate(start.getDate() - days);
    setStartDate(formatDateStr(start));
    setEndDate(formatDateStr(end));
    setStatusAnnouncement(`${t('counterBackfillTitle')}: ${presetLabel(preset)}`);
    trackEvent('station_history_range', {
      station_id: station.id,
      date_range: preset
    });
  };

  const handleRetryHistory = () => {
    setStatusAnnouncement(`${t('counterBackfillTitle')}: ${t('counterLoadingHistory')}`);
    setRetrySeq((seq) => seq + 1);
  };

  const handleDownloadCsv = () => {
    if (dailyData.length === 0) return;
    if (
      typeof document === 'undefined' ||
      typeof document.createElement !== 'function' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return;
    }
    const csv = buildStationHistoryCsv(station, dailyData);
    const safeId = (station.id || 'station').replace(/[^a-zA-Z0-9_-]/g, '_');
    try {
      if (pendingRevokeRef.current) {
        clearTimeout(pendingRevokeRef.current.timerId);
        try {
          if (typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(pendingRevokeRef.current.url);
          }
        } catch {
          // Ignore revoke failures on prior detached blob
        }
        pendingRevokeRef.current = null;
      }
      const link = document.createElement('a');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      if (!url) return;
      let didClick = false;
      try {
        link.href = url;
        link.setAttribute('download', `brussels-bike-${safeId}-${startDate}-${endDate}.csv`);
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
        }
      } finally {
        if (didClick) {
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
        } else {
          try {
            if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
              URL.revokeObjectURL(url);
            }
          } catch {
            // Ignore revoke failures in restricted contexts
          }
        }
      }
      trackEvent('data_export', {
        export_format: 'csv_station',
        station_id: station.id
      });
    } catch {
      // Download unavailable in restricted context
    }
  };

  const handleCompareClick = () => {
    trackEvent('station_duel', {
      station_id: station.id,
      action: 'open_drawer'
    });
    if (typeof onCompareStation === 'function') {
      onCompareStation(station.id);
    } else {
      setShowDuelModal(true);
    }
  };

  const cardBgClass = isDark
    ? 'bg-[#0f172a] border-white/10 text-white'
    : 'bg-white border-slate-200 text-slate-900 shadow-2xl';

  const presetLabel = (preset: '7d' | '30d' | '90d') => {
    if (preset === '7d') return t('counterLast7d');
    if (preset === '30d') return t('counterLast30d');
    return t('counterLast90d');
  };

  return (
    <>
      <AnimatePresence>
        <motion.div
          key="counter-details-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 bg-black/60 backdrop-blur-md z-50 flex justify-end cursor-pointer"
          onClick={(e) => {
            if ((!e || e.target === e.currentTarget) && typeof onClose === 'function') onClose();
          }}
        >
          <motion.div
            ref={drawerRef}
            key="counter-details-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="counter-details-title"
            tabIndex={-1}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-3xl h-full border-l p-5 sm:p-6 flex flex-col overflow-y-auto custom-scrollbar cursor-default outline-none ${cardBgClass}`}
          >
            {/* Header with Canonical Counter Switcher Dropdown */}
            <div className="flex justify-between items-start gap-3 pb-4 border-b border-slate-500/20">
              <div className="flex flex-col gap-1.5 flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    id="counter-details-title"
                    className="px-2.5 py-1 bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300 font-mono font-bold text-xs rounded-full"
                  >
                    {station.id}
                  </span>

                  <select
                    aria-label={t('counterSelectAria')}
                    value={station.id}
                    onChange={(e) => {
                      if (typeof onSelectCounter === 'function') onSelectCounter(e.target.value);
                    }}
                    className={`px-3 py-1.5 min-h-[32px] text-sm font-black rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 cursor-pointer border transition-all max-w-full ${
                      isDark
                        ? 'bg-black/90 border-emerald-500/40 text-emerald-300 hover:border-emerald-400'
                        : 'bg-slate-50 border-emerald-600 text-emerald-800 hover:border-emerald-700'
                    }`}
                  >
                    {STATIONS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.shortLabel}
                      </option>
                    ))}
                  </select>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 flex items-center gap-1.5 flex-wrap">
                  <MapPin size={12} className="text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>{station.caption}</span>
                  <span aria-hidden="true">&bull;</span>
                  <span className="text-emerald-700 dark:text-emerald-300 font-bold">
                    {station.district}
                  </span>
                  {corridorMeta && (
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-bold text-white"
                      style={{ backgroundColor: corridorMeta.color }}
                    >
                      {localizeCorridor(station.corridor)}
                    </span>
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                {/* Compare Station (Head-to-Head Duel) Button */}
                <button
                  type="button"
                  onClick={handleCompareClick}
                  className="px-3 py-1.5 min-h-[32px] bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 shadow-md transition-all cursor-pointer"
                >
                  <Swords size={14} aria-hidden="true" /> {t('counterCompareStation')}
                </button>

                {/* Direct Google Maps Deep Link */}
                <span id={newTabHintId} className="sr-only">
                  {newTabHint}
                </span>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${
                    isValidCoordinate(station.coordinates)
                      ? `${station.coordinates.lat},${station.coordinates.lng}`
                      : `${BRUSSELS_CENTER.lat},${BRUSSELS_CENTER.lng}`
                  }`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${t('counterMapsBtn')} — ${station.id}`}
                  aria-describedby={newTabHintId}
                  onClick={() =>
                    trackEvent('cta_click', {
                      cta_id: 'google_maps_station',
                      station_id: station.id
                    })
                  }
                  className="px-3 py-1.5 min-h-[32px] bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 shadow-md transition-all"
                >
                  <MapPin size={14} aria-hidden="true" /> {t('counterMapsBtn')} <ExternalLink size={12} aria-hidden="true" />
                </a>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('counterCloseAria')}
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

            {/* Counter Station WebP Photo Box & Live Stats */}
            <div className="grid grid-cols-12 gap-4 my-6">
              {/* WebP Station Photo Preview */}
              <div className="col-span-12 sm:col-span-5 relative rounded-2xl overflow-hidden border border-white/10 group min-h-[160px] shadow-lg bg-slate-900">
                <img
                  src={station.photo}
                  alt={`${t('counterStationPhoto')}: ${station.shortLabel}`}
                  decoding="async"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent flex flex-col justify-end p-3 text-white">
                  <span className="text-[10px] uppercase font-bold tracking-widest bg-emerald-700 px-2 py-0.5 rounded-md w-max">
                    {localizeCommune(station.commune)} ({station.postalCode})
                  </span>
                  <p className="text-xs font-bold mt-1 line-clamp-1">{station.caption}</p>
                </div>
              </div>

              {/* Quick Metrics Grid */}
              <div className="col-span-12 sm:col-span-7 grid grid-cols-2 gap-3">
                <div
                  className={`p-3.5 rounded-2xl border ${
                    isDark ? 'bg-white/5 border-white/10' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 uppercase tracking-wider font-bold">
                    {t('counterTodayTotal')}
                  </p>
                  <h3 className="text-2xl font-black text-blue-700 dark:text-blue-400 mt-0.5 tabular-nums">
                    {formatNumber(
                      sanitizeNonNegativeCount(
                        liveCount?.day_cnt,
                        sanitizeNonNegativeCount(station.peakDayBikes, 0)
                      )
                    )}
                  </h3>
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5">{t('counterTodaySub')}</p>
                </div>

                <div
                  className={`p-3.5 rounded-2xl border ${
                    isDark ? 'bg-white/5 border-white/10' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 uppercase tracking-wider font-bold">
                    {t('counterPastHour')}
                  </p>
                  <h3 className="text-2xl font-black text-emerald-700 dark:text-emerald-400 mt-0.5 tabular-nums">
                    {formatNumber(
                      sanitizeNonNegativeCount(
                        liveCount?.hour_cnt,
                        sanitizeNonNegativeCount(station.peakHourBikes, 0)
                      )
                    )}
                  </h3>
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5">{t('counterPastHourSub')}</p>
                </div>

                <div
                  className={`p-3.5 rounded-2xl border ${
                    isDark ? 'bg-white/5 border-white/10' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 uppercase tracking-wider font-bold flex items-center gap-1">
                    <Gauge size={12} className="text-amber-600 dark:text-amber-400" aria-hidden="true" /> {t('counterAvgSpeed')}
                  </p>
                  <h3 className="text-xl font-black text-amber-700 dark:text-amber-400 mt-0.5 tabular-nums">
                    {station.speedAvgLabel}
                  </h3>
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5">{t('counterMobilitySensor')}</p>
                </div>

                <div
                  className={`p-3.5 rounded-2xl border ${
                    isDark ? 'bg-white/5 border-white/10' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 uppercase tracking-wider font-bold flex items-center gap-1">
                    <Clock size={12} className="text-purple-600 dark:text-purple-400" aria-hidden="true" /> {t('counterPeakHour')}
                  </p>
                  <h3 className="text-xs font-bold text-purple-700 dark:text-purple-300 mt-1 line-clamp-1 tabular-nums">
                    {station.peakHourLabel}
                  </h3>
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5">{t('counterDailyMaxFlow')}</p>
                </div>
              </div>
            </div>

            {/* Podium Records */}
            <div
              className={`p-5 rounded-2xl border mb-6 ${
                isDark
                  ? 'bg-emerald-500/5 border-emerald-500/20 text-white'
                  : 'bg-emerald-50/80 border-emerald-200 text-slate-900'
              }`}
            >
              <div className="flex items-center gap-2 mb-3">
                <Award className="text-emerald-700 dark:text-emerald-400" size={20} aria-hidden="true" />
                <h3
                  className={`font-black text-sm uppercase tracking-wider ${
                    isDark ? 'text-white' : 'text-slate-950'
                  }`}
                >
                  {t('counterRecordsPodium')}
                </h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-center">
                <div
                  className={`p-3 rounded-xl border ${
                    isDark
                      ? 'bg-black/40 border-emerald-500/20'
                      : 'bg-white border-emerald-300 shadow-sm'
                  }`}
                >
                  <p
                    className={`text-[10px] uppercase font-bold ${
                      isDark ? 'text-slate-300' : 'text-slate-700'
                    }`}
                  >
                    {t('counterBestDay')}
                  </p>
                  <h4
                    className={`text-xl font-black mt-1 tabular-nums ${
                      isDark ? 'text-emerald-400' : 'text-emerald-700'
                    }`}
                  >
                    {formatNumber(sanitizeNonNegativeCount(records.bestDay.count, 0))}
                  </h4>
                  <p
                    className={`text-[10px] font-bold mt-0.5 tabular-nums ${
                      isDark ? 'text-slate-400' : 'text-slate-600'
                    }`}
                  >
                    {records.bestDay.date ?? t('counterPeakBaseline')}
                  </p>
                </div>
                <div
                  className={`p-3 rounded-xl border ${
                    isDark
                      ? 'bg-black/40 border-emerald-500/20'
                      : 'bg-white border-emerald-300 shadow-sm'
                  }`}
                >
                  <p
                    className={`text-[10px] uppercase font-bold ${
                      isDark ? 'text-slate-300' : 'text-slate-700'
                    }`}
                  >
                    {t('counterBestMonth')}
                  </p>
                  <h4
                    className={`text-xl font-black mt-1 tabular-nums ${
                      isDark ? 'text-blue-400' : 'text-blue-700'
                    }`}
                  >
                    {formatNumber(sanitizeNonNegativeCount(records.bestMonth.count, 0))}
                  </h4>
                  <p
                    className={`text-[10px] font-bold mt-0.5 ${
                      isDark ? 'text-slate-400' : 'text-slate-600'
                    }`}
                  >
                    {bestMonthDisplay}
                  </p>
                </div>
                <div
                  className={`p-3 rounded-xl border ${
                    isDark
                      ? 'bg-black/40 border-emerald-500/20'
                      : 'bg-white border-emerald-300 shadow-sm'
                  }`}
                >
                  <p
                    className={`text-[10px] uppercase font-bold ${
                      isDark ? 'text-slate-300' : 'text-slate-700'
                    }`}
                  >
                    {t('counterPeriodTotal')}
                  </p>
                  <h4
                    className={`text-xl font-black mt-1 tabular-nums ${
                      isDark ? 'text-amber-400' : 'text-amber-700'
                    }`}
                  >
                    {formatNumber(sanitizeNonNegativeCount(records.totalPeriod, 0))}
                  </h4>
                  <p
                    className={`text-[10px] font-bold mt-0.5 ${
                      isDark ? 'text-slate-400' : 'text-slate-600'
                    }`}
                  >
                    {t('counterSelectedQuery')}
                  </p>
                </div>
              </div>
            </div>

            {/* Historical Backfill Date Range Selector & CSV Export */}
            <div className="flex flex-col gap-3 mb-4">
              <div className="flex justify-between items-center flex-wrap gap-2">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Calendar size={16} className="text-emerald-700 dark:text-emerald-400" aria-hidden="true" /> {t('counterBackfillTitle')}
                </h3>
                <div className="flex items-center gap-2 flex-wrap">
                  <div role="tablist" aria-label={t('counterBackfillTitle')} className="flex items-center gap-1">
                    {(['7d', '30d', '90d'] as const).map((preset, idx, arr) => (
                      <button
                        key={preset}
                        id={`counter-preset-tab-${preset}`}
                        type="button"
                        role="tab"
                        aria-selected={activePreset === preset}
                        aria-controls="counter-history-panel"
                        tabIndex={activePreset === preset ? 0 : -1}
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
                            handlePresetChange(arr[nextIdx]);
                            btn?.focus();
                          }
                        }}
                        onClick={() => handlePresetChange(preset)}
                        className={`px-3 py-1 min-h-[28px] text-xs font-bold rounded-lg transition-all cursor-pointer ${
                          activePreset === preset
                            ? 'bg-emerald-700 text-white shadow-sm'
                            : isDark
                              ? 'bg-white/5 hover:bg-white/10 text-slate-300'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                        }`}
                      >
                        {presetLabel(preset)}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleDownloadCsv}
                    disabled={isLoading || dailyData.length === 0}
                    aria-label={t('counterDownloadCsvAria', { id: station.id })}
                    className={`px-3 py-1 min-h-[28px] text-xs font-bold rounded-lg flex items-center gap-1.5 border transition-all ${
                      isLoading || dailyData.length === 0
                        ? 'opacity-50 cursor-not-allowed border-slate-500/20 text-slate-500 dark:text-slate-400'
                        : isDark
                          ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-300 cursor-pointer'
                          : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-800 cursor-pointer'
                    }`}
                  >
                    <Download size={13} aria-hidden="true" /> {t('counterCsvBtn')}
                  </button>
                </div>
              </div>
            </div>

            <div
              role="status"
              aria-live="polite"
              aria-atomic="true"
              data-testid="counter-details-live-region"
              className="sr-only"
            >
              {statusAnnouncement}
            </div>

            {/* Daily Breakdown Chart */}
            <div
              className="flex-1 min-h-[260px] mb-6"
              role="region"
              aria-label={`${t('counterBackfillTitle')} — ${station.id}`}
            >
              <div
                id="counter-history-panel"
                role="tabpanel"
                aria-labelledby={`counter-preset-tab-${activePreset}`}
                aria-busy={isLoading}
                className="h-full"
              >
              {isLoading ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="h-64 flex items-center justify-center text-slate-600 dark:text-slate-300 text-sm animate-pulse"
                >
                  {t('counterLoadingHistory')}
                </div>
              ) : historyError && dailyData.length === 0 ? (
                <div
                  role="alert"
                  aria-live="assertive"
                  className="h-64 flex flex-col items-center justify-center gap-3 text-rose-700 dark:text-rose-300 text-xs rounded-2xl border border-dashed border-rose-500/40 bg-rose-500/5 px-4 text-center"
                >
                  <span>{t('ecoUnavailable')}</span>
                  <button
                    type="button"
                    onClick={handleRetryHistory}
                    className="px-3 py-1.5 min-h-[32px] rounded-xl text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    {t('errorBoundaryRetry')}
                  </button>
                </div>
              ) : dailyData.length === 0 ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="h-64 flex items-center justify-center text-slate-600 dark:text-slate-300 text-xs rounded-2xl border border-dashed border-slate-500/25"
                >
                  {t('ecoUnavailable')}
                </div>
              ) : (
                <>
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={dailyData} margin={COUNTER_CHART_MARGIN}>
                      <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridStroke} />
                      <XAxis dataKey="date" stroke={chartTheme.axisStroke} fontSize={10} />
                      <YAxis
                        stroke={chartTheme.axisStroke}
                        fontSize={10}
                        domain={[0, counterYAxisMax]}
                        tickFormatter={formatAxisTick}
                      />
                      <Tooltip
                        contentStyle={chartTheme.tooltipStyle}
                        formatter={(val: unknown) => {
                          const n = Number(val);
                          return [
                            `${formatNumber(sanitizeNonNegativeCount(n, 0))} ${t('bikesUnit')}`,
                            t('counterTodayTotal')
                          ];
                        }}
                      />
                      <Bar dataKey="count" fill="#10b981" radius={COUNTER_BAR_RADIUS} />
                    </BarChart>
                  </ResponsiveContainer>
                  <table className="sr-only">
                    <caption>{t('a11yChartDataSummary')}: {station.id}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t('a11yDateColumn')}</th>
                        <th scope="col">{t('a11yCountColumn')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dailyData.map((row) => (
                        <tr key={row.fullDate}>
                          <td>{row.fullDate}</td>
                          <td>{formatNumber(sanitizeNonNegativeCount(row.count, 0))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      </AnimatePresence>

      {/* Inline Head-to-Head Station Duel Modal when parent doesn't supply onCompareStation */}
      {!onCompareStation && (
        <StationDuelModal
          isOpen={showDuelModal}
          onClose={() => setShowDuelModal(false)}
          isDark={isDark}
          initialStationA={station.id}
          liveData={liveCount ? { [station.id]: liveCount } : undefined}
          onSelectStation={(id) => {
            setShowDuelModal(false);
            if (typeof onSelectCounter === 'function') {
              onSelectCounter(id);
            }
          }}
        />
      )}
    </>
  );
}
