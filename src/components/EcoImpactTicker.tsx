import React, { useMemo } from 'react';
import { Leaf, Car, Route, Flame, TrendingUp, Share2 } from 'lucide-react';
import type { CorridorIntelligenceReport, CorridorRollup, SurgeStatus } from '../types';
import { useI18n } from '../i18n/useI18n';
import { trackEvent } from '../services/analytics';

const SURGE_STATUS_RANK: Readonly<Record<SurgeStatus, number>> = {
  surge: 3,
  elevated: 2,
  normal: 1,
  quiet: 0,
};

function getSurgeStatusRank(status: unknown): number {
  if (typeof status !== 'string') return 0;
  return Object.prototype.hasOwnProperty.call(SURGE_STATUS_RANK, status)
    ? SURGE_STATUS_RANK[status as SurgeStatus]
    : 0;
}

const SAFE_CSS_COLOR_RE =
  /^(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgba?|hsla?)\(\s*[\d.\s,%/-]+\)|[a-zA-Z]{3,24})$/;

function toNonNegativeFinite(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return value === 0 ? 0 : value;
}

function toFiniteOrZero(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return value === 0 ? 0 : value;
}

export function toSafeCssColor(raw: unknown, fallback = '#10b981'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_CSS_COLOR_RE.test(trimmed)) return fallback;
  return trimmed;
}

/**
 * Prioritize surging & elevated corridors first, then highest daily volume,
 * without mutating the source array.
 */
export function rankHighlightedCorridors(
  corridors: readonly CorridorRollup[] | null | undefined,
  limit = 6,
): CorridorRollup[] {
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 6;
  if (!Array.isArray(corridors) || safeLimit === 0 || corridors.length === 0) return [];
  return corridors
    .filter(
      (c): c is CorridorRollup =>
        Boolean(c && typeof c === 'object' && typeof c.corridor === 'string' && c.corridor.trim().length > 0),
    )
    .sort((a, b) => {
      const diff = getSurgeStatusRank(b.status) - getSurgeStatusRank(a.status);
      if (diff !== 0) return diff;
      const volDiff = toNonNegativeFinite(b.totalDayCount) - toNonNegativeFinite(a.totalDayCount);
      if (volDiff !== 0) return volDiff;
      return String(a.corridor ?? '').localeCompare(String(b.corridor ?? ''));
    })
    .slice(0, safeLimit);
}

export interface EcoImpactTickerProps {
  report: CorridorIntelligenceReport;
  isDark: boolean;
  isLoading?: boolean;
  hasLiveData?: boolean;
  dataSource?: string;
  observedAt?: string | null;
  onSelectStation?: (stationId: string) => void;
  onOpenShare?: () => void;
}

function getSurgeBadgeStyle(status: SurgeStatus): string {
  switch (status) {
    case 'surge':
      return 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30';
    case 'elevated':
      return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
    case 'quiet':
      return 'bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-500/15 dark:text-slate-300 dark:border-slate-500/30';
    default:
      return 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30';
  }
}

export const EcoImpactTicker: React.FC<EcoImpactTickerProps> = ({
  report,
  isDark,
  isLoading = false,
  hasLiveData = true,
  dataSource = 'live',
  observedAt = null,
  onSelectStation,
  onOpenShare,
}) => {
  const { t, formatNumber, localizeCorridor, localizeMomentum } = useI18n();
  const ecoImpact = report?.ecoImpact;
  const networkTotals = report?.networkTotals;
  const corridors = Array.isArray(report?.corridors) ? report.corridors : [];

  // Prioritize surging & elevated corridors first, then highest daily volume (memoized before early return)
  const highlightedCorridors = useMemo(() => rankHighlightedCorridors(corridors, 6), [corridors]);

  if (!hasLiveData) {
    return (
      <section
        aria-label={t('ecoTitle')}
        aria-busy={isLoading ? true : undefined}
        className={`rounded-3xl border p-4 sm:p-5 transition-colors flex flex-col justify-between gap-4 min-h-[336px] ${
          isDark
            ? 'bg-gradient-to-r from-emerald-950/35 via-slate-900/70 to-teal-950/35 border-emerald-500/25 text-white'
            : 'bg-gradient-to-r from-emerald-50/90 via-white to-teal-50/90 border-emerald-200 text-slate-900 shadow-sm'
        }`}
      >
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25">
              <Leaf size={16} aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider">
                {t('ecoTitle')}
              </h2>
              <p
                role="status"
                aria-live="polite"
                className="text-[11px] text-slate-600 dark:text-slate-300"
              >
                {isLoading ? t('ecoLoading') : t('ecoUnavailable')}
              </p>
            </div>
          </div>
        </div>
        {isLoading && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 animate-pulse" aria-hidden="true">
              <div className="h-[74px] rounded-2xl bg-slate-500/15" />
              <div className="h-[74px] rounded-2xl bg-slate-500/15" />
              <div className="h-[74px] rounded-2xl bg-slate-500/15" />
            </div>
            <div className="flex flex-col gap-2 animate-pulse" aria-hidden="true">
              <div className="h-3 w-32 rounded bg-slate-500/15" />
              <div className="flex flex-wrap gap-2">
                <div className="h-8 w-44 rounded-xl bg-slate-500/15" />
                <div className="h-8 w-48 rounded-xl bg-slate-500/15" />
                <div className="h-8 w-40 rounded-xl bg-slate-500/15" />
              </div>
            </div>
            <div className="h-5 border-t border-slate-500/15" aria-hidden="true" />
          </>
        )}
      </section>
    );
  }

  const safeActiveStations = Math.round(toNonNegativeFinite(networkTotals?.activeStations));
  const safeTotalStations = Math.round(toNonNegativeFinite(networkTotals?.totalStations));
  const safeEstimatedKm = toNonNegativeFinite(ecoImpact?.estimatedKmCycled);
  const safeCo2Kg = toNonNegativeFinite(ecoImpact?.co2AvoidedKg);
  const rawCo2Tonnes = ecoImpact?.co2AvoidedTonnes;
  const safeCo2Tonnes =
    typeof rawCo2Tonnes === 'number' && Number.isFinite(rawCo2Tonnes) && rawCo2Tonnes > 0
      ? rawCo2Tonnes
      : toNonNegativeFinite(safeCo2Kg / 1000);
  const safeCarCommutes = Math.round(toNonNegativeFinite(ecoImpact?.carCommutesAvoided));
  const safeObservedAt =
    typeof observedAt === 'string' && observedAt.trim().length > 0 ? observedAt.trim() : '—';

  const co2Display =
    safeCo2Kg >= 1000
      ? `${formatNumber(safeCo2Tonnes, { maximumFractionDigits: 2 })} t`
      : `${formatNumber(Math.round(safeCo2Kg))} kg`;

  return (
    <section
      aria-label={t('ecoTitle')}
      aria-busy={isLoading ? true : undefined}
      className={`rounded-3xl border p-4 sm:p-5 transition-colors flex flex-col justify-between gap-4 min-h-[336px] ${
        isDark
          ? 'bg-gradient-to-r from-emerald-950/35 via-slate-900/70 to-teal-950/35 border-emerald-500/25 text-white'
          : 'bg-gradient-to-r from-emerald-50/90 via-white to-teal-50/90 border-emerald-200 text-slate-900 shadow-sm'
      }`}
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="p-2 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25">
            <Leaf size={16} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider">
              {t('ecoTitle')}
            </h2>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
              {t('ecoSubtitle', {
                active: safeActiveStations,
                total: safeTotalStations,
              })}
            </p>
          </div>
        </div>

        {typeof onOpenShare === 'function' && (
          <button
            type="button"
            onClick={() => {
              trackEvent('cta_click', { cta_id: 'eco_share_card', tab_name: 'dashboard' });
              onOpenShare();
            }}
            className={`px-3 py-1.5 min-h-[32px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:focus-visible:ring-emerald-400 focus-visible:ring-offset-2 ${
              isDark ? 'focus-visible:ring-offset-slate-900' : 'focus-visible:ring-offset-white'
            }`}
          >
            <Share2 size={13} aria-hidden="true" /> {t('shareCardCta')}
          </button>
        )}
      </div>

      {/* 3 Eco Impact KPI Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div
          className={`rounded-2xl p-3.5 border flex items-center gap-3 ${
            isDark ? 'bg-black/30 border-white/10' : 'bg-white border-slate-200/80'
          }`}
        >
          <div className="p-2.5 rounded-xl bg-sky-500/15 text-sky-700 dark:text-sky-400 shrink-0">
            <Route size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider font-bold text-slate-600 dark:text-slate-300 truncate">
              {t('kmCycledLabel')}
            </p>
            <p className="text-xl sm:text-2xl font-black tracking-tight tabular-nums">
              {formatNumber(Math.round(safeEstimatedKm))}{' '}
              <span className="text-xs font-bold text-slate-600 dark:text-slate-300">km</span>
            </p>
          </div>
        </div>

        <div
          className={`rounded-2xl p-3.5 border flex items-center gap-3 ${
            isDark ? 'bg-black/30 border-white/10' : 'bg-white border-slate-200/80'
          }`}
        >
          <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 shrink-0">
            <Leaf size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider font-bold text-slate-600 dark:text-slate-300 truncate">
              {t('co2AvoidedLabel')}
            </p>
            <p className="text-xl sm:text-2xl font-black tracking-tight text-emerald-700 dark:text-emerald-400 tabular-nums">
              {co2Display}
            </p>
          </div>
        </div>

        <div
          className={`rounded-2xl p-3.5 border flex items-center gap-3 ${
            isDark ? 'bg-black/30 border-white/10' : 'bg-white border-slate-200/80'
          }`}
        >
          <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 shrink-0">
            <Car size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider font-bold text-slate-600 dark:text-slate-300 truncate">
              {t('carTripsDisplacedLabel')}
            </p>
            <p className="text-xl sm:text-2xl font-black tracking-tight tabular-nums">
              {formatNumber(safeCarCommutes)}
            </p>
          </div>
        </div>
      </div>

      {/* Surging & Active Corridor Badges */}
      <div className="flex flex-col gap-2">
        <p className="text-[10px] uppercase tracking-wider font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
          <TrendingUp size={12} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" /> {t('surgingCorridorsLabel')}
        </p>
        <div className="flex items-center gap-2 flex-wrap">
          {highlightedCorridors.length === 0 ? (
            <p role="status" aria-live="polite" className="text-xs text-slate-600 dark:text-slate-300">
              {t('ecoUnavailable')}
            </p>
          ) : (
            highlightedCorridors.map((corridor, idx) => {
              const safeDelta = toFiniteOrZero(corridor.deltaPct);
              const safeDayCount = toNonNegativeFinite(corridor.totalDayCount);
              const sign = safeDelta > 0 ? '+' : '';
              const isSurge = corridor.status === 'surge' || corridor.status === 'elevated';
              const topId =
                typeof corridor.topStation?.stationId === 'string' &&
                corridor.topStation.stationId.trim().length > 0
                  ? corridor.topStation.stationId.trim()
                  : undefined;
              const canSelect = Boolean(topId && typeof onSelectStation === 'function');
              const corridorName = localizeCorridor(corridor.corridor);
              const dotColor = toSafeCssColor(corridor.color);
              return (
                <button
                  key={`${corridor.corridor}-${idx}`}
                  type="button"
                  disabled={!canSelect}
                  onClick={() => topId && typeof onSelectStation === 'function' && onSelectStation(topId)}
                  className={`px-2.5 py-1.5 min-h-[32px] rounded-xl border text-xs font-semibold flex items-center gap-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:focus-visible:ring-emerald-400 ${
                    canSelect ? 'cursor-pointer' : 'cursor-default opacity-90'
                  } ${
                    isDark
                      ? 'bg-white/[0.04] border-white/10 hover:border-emerald-400/60 text-slate-100'
                      : 'bg-white border-slate-200 hover:border-emerald-600 text-slate-800 shadow-xs'
                  }`}
                  title={`${corridorName}: ${formatNumber(safeDayCount)} ${t('bikesUnit')} (${sign}${safeDelta}% ${t('deltaVsBaseline')})`}
                >
                  <span
                    aria-hidden="true"
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: dotColor }}
                  />
                  <span className="font-bold">{corridorName}</span>
                  <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                    {formatNumber(safeDayCount)}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[9px] font-black border flex items-center gap-0.5 tabular-nums ${getSurgeBadgeStyle(
                      corridor.status,
                    )}`}
                  >
                    {isSurge && <Flame size={9} aria-hidden="true" />}
                    {localizeMomentum(corridor.status)} {sign}
                    {safeDelta}%
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Provenance & Methodology Footer */}
      <div className="pt-2 border-t border-slate-500/15 flex items-center justify-between gap-2 flex-wrap text-[10px] text-slate-600 dark:text-slate-300 tabular-nums">
        <span>
          {t('ecoProvenance', {
            source:
              dataSource === 'stale-cache'
                ? t('sourceStale')
                : dataSource === 'cache'
                  ? t('sourceCache')
                  : dataSource === 'fallback'
                    ? t('sourceFallback')
                    : t('sourceLive'),
            time: safeObservedAt,
          })}
        </span>
        <span>{t('ecoMethodologyNote')}</span>
      </div>
    </section>
  );
};
