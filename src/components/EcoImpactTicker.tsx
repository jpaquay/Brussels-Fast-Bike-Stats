import React from 'react';
import { Leaf, Car, Route, Flame, TrendingUp, Share2 } from 'lucide-react';
import type { CorridorIntelligenceReport, SurgeStatus } from '../types';
import { useI18n } from '../i18n/useI18n';
import { trackEvent } from '../services/analytics';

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
      return 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30';
    case 'elevated':
      return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30';
    case 'quiet':
      return 'bg-slate-500/15 text-slate-500 dark:text-slate-400 border-slate-500/30';
    default:
      return 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30';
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
  const { ecoImpact, networkTotals, corridors } = report;

  if (!hasLiveData) {
    return (
      <section
        aria-label={t('ecoTitle')}
        className={`rounded-3xl border p-4 sm:p-5 transition-colors flex flex-col gap-3 ${
          isDark
            ? 'bg-gradient-to-r from-emerald-950/35 via-slate-900/70 to-teal-950/35 border-emerald-500/25 text-white'
            : 'bg-gradient-to-r from-emerald-50/90 via-white to-teal-50/90 border-emerald-200 text-slate-900 shadow-sm'
        }`}
      >
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
              <Leaf size={16} />
            </span>
            <div>
              <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider">
                {t('ecoTitle')}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isLoading ? t('ecoLoading') : t('ecoUnavailable')}
              </p>
            </div>
          </div>
        </div>
        {isLoading && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 animate-pulse" aria-hidden="true">
            <div className="h-16 rounded-2xl bg-slate-500/15" />
            <div className="h-16 rounded-2xl bg-slate-500/15" />
            <div className="h-16 rounded-2xl bg-slate-500/15" />
          </div>
        )}
      </section>
    );
  }

  const co2Display =
    ecoImpact.co2AvoidedKg >= 1000
      ? `${formatNumber(ecoImpact.co2AvoidedTonnes, { maximumFractionDigits: 2 })} t`
      : `${formatNumber(Math.round(ecoImpact.co2AvoidedKg))} kg`;

  // Prioritize surging & elevated corridors first, then highest daily volume
  const highlightedCorridors = [...corridors]
    .sort((a, b) => {
      const rank = (s: SurgeStatus) => (s === 'surge' ? 3 : s === 'elevated' ? 2 : s === 'normal' ? 1 : 0);
      const diff = rank(b.status) - rank(a.status);
      if (diff !== 0) return diff;
      return b.totalDayCount - a.totalDayCount;
    })
    .slice(0, 6);

  return (
    <section
      aria-label={t('ecoTitle')}
      className={`rounded-3xl border p-4 sm:p-5 transition-colors flex flex-col gap-4 ${
        isDark
          ? 'bg-gradient-to-r from-emerald-950/35 via-slate-900/70 to-teal-950/35 border-emerald-500/25 text-white'
          : 'bg-gradient-to-r from-emerald-50/90 via-white to-teal-50/90 border-emerald-200 text-slate-900 shadow-sm'
      }`}
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="p-2 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
            <Leaf size={16} />
          </span>
          <div>
            <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider">
              {t('ecoTitle')}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {t('ecoSubtitle', {
                active: networkTotals.activeStations,
                total: networkTotals.totalStations,
              })}
            </p>
          </div>
        </div>

        {onOpenShare && (
          <button
            type="button"
            onClick={() => {
              trackEvent('cta_click', { cta_id: 'eco_share_card', tab_name: 'dashboard' });
              onOpenShare();
            }}
            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
          >
            <Share2 size={13} /> {t('shareCardCta')}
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
          <div className="p-2.5 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400 shrink-0">
            <Route size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider font-bold text-slate-500 dark:text-slate-400 truncate">
              {t('kmCycledLabel')}
            </p>
            <p className="text-xl sm:text-2xl font-black tracking-tight tabular-nums">
              {formatNumber(Math.round(ecoImpact.estimatedKmCycled))}{' '}
              <span className="text-xs font-bold text-slate-400">km</span>
            </p>
          </div>
        </div>

        <div
          className={`rounded-2xl p-3.5 border flex items-center gap-3 ${
            isDark ? 'bg-black/30 border-white/10' : 'bg-white border-slate-200/80'
          }`}
        >
          <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
            <Leaf size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider font-bold text-slate-500 dark:text-slate-400 truncate">
              {t('co2AvoidedLabel')}
            </p>
            <p className="text-xl sm:text-2xl font-black tracking-tight text-emerald-600 dark:text-emerald-400 tabular-nums">
              {co2Display}
            </p>
          </div>
        </div>

        <div
          className={`rounded-2xl p-3.5 border flex items-center gap-3 ${
            isDark ? 'bg-black/30 border-white/10' : 'bg-white border-slate-200/80'
          }`}
        >
          <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
            <Car size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider font-bold text-slate-500 dark:text-slate-400 truncate">
              {t('carTripsDisplacedLabel')}
            </p>
            <p className="text-xl sm:text-2xl font-black tracking-tight tabular-nums">
              {formatNumber(ecoImpact.carCommutesAvoided)}
            </p>
          </div>
        </div>
      </div>

      {/* Surging & Active Corridor Badges */}
      <div className="flex flex-col gap-2">
        <p className="text-[10px] uppercase tracking-wider font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <TrendingUp size={12} className="text-emerald-500" /> {t('surgingCorridorsLabel')}
        </p>
        <div className="flex items-center gap-2 flex-wrap">
          {highlightedCorridors.map((corridor) => {
            const sign = corridor.deltaPct > 0 ? '+' : '';
            const isSurge = corridor.status === 'surge' || corridor.status === 'elevated';
            const topId = corridor.topStation?.stationId;
            const corridorName = localizeCorridor(corridor.corridor);
            return (
              <button
                key={corridor.corridor}
                type="button"
                onClick={() => topId && onSelectStation?.(topId)}
                className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer ${
                  isDark
                    ? 'bg-white/[0.04] border-white/10 hover:border-emerald-400/60 text-slate-100'
                    : 'bg-white border-slate-200 hover:border-emerald-500 text-slate-800 shadow-xs'
                }`}
                title={`${corridorName}: ${formatNumber(corridor.totalDayCount)} ${t('bikesUnit')} (${sign}${corridor.deltaPct}% ${t('deltaVsBaseline')})`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: corridor.color }}
                />
                <span className="font-bold">{corridorName}</span>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {formatNumber(corridor.totalDayCount)}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[9px] font-black border flex items-center gap-0.5 tabular-nums ${getSurgeBadgeStyle(
                    corridor.status,
                  )}`}
                >
                  {isSurge && <Flame size={9} />}
                  {localizeMomentum(corridor.status)} {sign}
                  {corridor.deltaPct}%
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Provenance & Methodology Footer */}
      <div className="pt-2 border-t border-slate-500/15 flex items-center justify-between gap-2 flex-wrap text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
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
            time: observedAt || '—',
          })}
        </span>
        <span>{t('ecoMethodologyNote')}</span>
      </div>
    </section>
  );
};
