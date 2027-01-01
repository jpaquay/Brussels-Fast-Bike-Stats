import React from 'react';
import { CloudSun, Wind, Droplets, RefreshCw, Clock, ShieldCheck } from 'lucide-react';
import type { BrusselsWeatherReport, HourlyForecastPoint, RideabilityTier } from '../services/weatherEngine';
import { useI18n } from '../i18n/useI18n';

export const SPARKLINE_WIDTH = 260;
export const SPARKLINE_HEIGHT = 52;

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function toClampedFinite(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return normalizeZero(min);
  return normalizeZero(Math.min(max, Math.max(min, value)));
}

function toNonNegativeFinite(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return normalizeZero(value);
}

export function sanitizeImpactPct(raw: unknown): string {
  if (typeof raw !== 'string') return '—';
  const trimmed = raw.trim();
  if (!trimmed || /\b(?:nan|infinity|null|undefined)\b/i.test(trimmed)) return '—';
  return trimmed;
}

function sanitizeLabel(raw: unknown): string {
  if (typeof raw !== 'string') return '—';
  const trimmed = raw.trim();
  if (!trimmed || /\b(?:nan|infinity|null|undefined)\b/i.test(trimmed)) return '—';
  return trimmed;
}

export interface SparklineMetrics {
  points: Array<{
    time: string;
    precipitationProbability: number;
    windGusts: number;
  }>;
  maxRainPct: number;
  maxGusts: number;
  scaleMaxGusts: number;
  windLinePoints: string;
  hasLine: boolean;
}

/**
 * Sanitize and compute safe SVG geometry for the hourly rain % & wind gusts sparkline,
 * defending against empty, single-point, negative, and non-finite forecast values.
 */
export function computeSparklineMetrics(
  rawHourly: readonly HourlyForecastPoint[] | null | undefined,
  chartW = SPARKLINE_WIDTH,
  chartH = SPARKLINE_HEIGHT,
): SparklineMetrics {
  const safeW = Number.isFinite(chartW) && chartW > 0 ? chartW : SPARKLINE_WIDTH;
  const safeH = Number.isFinite(chartH) && chartH > 0 ? chartH : SPARKLINE_HEIGHT;

  const points = (Array.isArray(rawHourly) ? rawHourly.slice(0, 24) : []).map((h) => ({
    time: typeof h?.time === 'string' ? h.time.trim() : '',
    precipitationProbability: toClampedFinite(h?.precipitationProbability, 0, 100),
    windGusts: toNonNegativeFinite(h?.windGusts),
  }));

  const maxRainPct = normalizeZero(
    points.reduce((m, p) => Math.max(m, p.precipitationProbability), 0),
  );
  const maxGusts = normalizeZero(points.reduce((m, p) => Math.max(m, p.windGusts), 0));
  const scaleMaxGusts = Math.max(40, maxGusts);
  const plotH = Math.max(0, safeH - 8);
  const padY = Math.min(4, (safeH - plotH) / 2);

  const windLinePoints = points
    .map((pt, idx) => {
      const x = points.length > 1 ? (idx / (points.length - 1)) * safeW : safeW / 2;
      const rawY = safeH - (Math.min(scaleMaxGusts, pt.windGusts) / scaleMaxGusts) * plotH - padY;
      const y = Math.min(safeH, Math.max(0, rawY));
      return `${normalizeZero(x).toFixed(1)},${normalizeZero(y).toFixed(1)}`;
    })
    .join(' ');

  return {
    points,
    maxRainPct,
    maxGusts,
    scaleMaxGusts,
    windLinePoints,
    hasLine: points.length > 1,
  };
}

export interface RideabilityCardProps {
  weather: BrusselsWeatherReport | null;
  isLoading: boolean;
  onRefresh: () => void;
  isDark: boolean;
}

function getTierStyles(tier: RideabilityTier): {
  stroke: string;
  text: string;
  badge: string;
} {
  switch (tier) {
    case 'Optimal':
      return {
        stroke: '#047857',
        text: 'text-emerald-700 dark:text-emerald-400',
        badge: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
      };
    case 'Good':
      return {
        stroke: '#0284c7',
        text: 'text-sky-700 dark:text-sky-400',
        badge: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
      };
    case 'Breezy/Damp':
      return {
        stroke: '#d97706',
        text: 'text-amber-800 dark:text-amber-300',
        badge: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
      };
    default:
      return {
        stroke: '#e11d48',
        text: 'text-rose-700 dark:text-rose-400',
        badge: 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
      };
  }
}

export const RideabilityCard: React.FC<RideabilityCardProps> = ({
  weather,
  isLoading,
  onRefresh,
  isDark,
}) => {
  const { t, lang, localizeWeatherCondition, localizeGearTip } = useI18n();

  const formatObservedAt = (raw?: string): string => {
    if (typeof raw !== 'string') return '—';
    const trimmed = raw.trim();
    if (!trimmed) return '—';
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) return trimmed;
    const locale = lang === 'fr' ? 'fr-BE' : lang === 'nl' ? 'nl-BE' : 'en-GB';
    try {
      return new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Europe/Brussels',
      }).format(d);
    } catch {
      return trimmed;
    }
  };

  const handleRefresh = () => {
    if (typeof onRefresh === 'function') {
      onRefresh();
    }
  };

  if (!weather) {
    return (
      <section
        aria-label={t('rideabilityBadge')}
        aria-busy={isLoading ? true : undefined}
        className={`col-span-12 lg:col-span-5 border p-4 sm:p-5 rounded-3xl relative overflow-hidden transition-colors flex flex-col justify-between gap-3 ${
          isDark
            ? 'bg-gradient-to-br from-blue-950/45 via-slate-900/70 to-emerald-950/40 border-blue-500/30 text-white'
            : 'bg-gradient-to-br from-blue-50 via-white to-emerald-50 border-blue-200 text-slate-900 shadow-sm'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="px-2 py-0.5 bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300 text-[9px] font-bold rounded-full uppercase tracking-wider flex items-center gap-1">
            <CloudSun size={10} aria-hidden="true" /> {t('rideabilityBadge')}
          </span>
          <button
            type="button"
            onClick={handleRefresh}
            aria-busy={isLoading ? true : undefined}
            className="text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white px-2 py-1 min-w-[28px] min-h-[28px] rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1 text-[10px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:focus-visible:ring-emerald-400"
            title={t('refreshWeather')}
            aria-label={t('refreshWeather')}
          >
            <RefreshCw size={12} aria-hidden="true" className={isLoading ? 'animate-spin' : ''} />
            <span>{t('staleDataRetry')}</span>
          </button>
        </div>

        {isLoading ? (
          <div
            className="space-y-3 py-4 animate-pulse"
            role="status"
            aria-live="polite"
            aria-label={t('weatherLoading')}
          >
            <div className="flex items-center gap-3">
              <div className="w-20 h-20 rounded-full bg-slate-500/15 shrink-0" />
              <div className="space-y-2 flex-1">
                <div className="h-5 w-36 rounded-lg bg-slate-500/15" />
                <div className="h-3.5 w-48 rounded-lg bg-slate-500/15" />
              </div>
            </div>
            <div className="h-10 rounded-2xl bg-slate-500/15" />
            <div className="h-14 rounded-2xl bg-slate-500/15" />
            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {t('weatherLoading')}
            </p>
          </div>
        ) : (
          <div className="py-6 space-y-2" aria-live="polite">
            <h2 className="text-base font-black">{t('weatherUnavailable')}</h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t('weatherProvenance', { time: '—' })}
            </p>
          </div>
        )}
      </section>
    );
  }

  const score = normalizeZero(Math.round(toClampedFinite(weather.rideabilityScore, 0, 100)));
  const safeTemperature =
    typeof weather.temperature === 'number' && Number.isFinite(weather.temperature)
      ? normalizeZero(weather.temperature)
      : '—';
  const safeWindSpeed = toNonNegativeFinite(weather.windSpeed);
  const safeWindGusts = toNonNegativeFinite(weather.windGusts);
  const safeHumidity = normalizeZero(Math.round(toClampedFinite(weather.humidity, 0, 100)));
  const safeImpactPct = sanitizeImpactPct(weather.impactPct);
  const tier: RideabilityTier = weather.rideabilityTier;
  const tierStyles = getTierStyles(tier);

  const tierLabel =
    tier === 'Optimal'
      ? t('tierOptimal')
      : tier === 'Good'
        ? t('tierGood')
        : tier === 'Breezy/Damp'
          ? t('tierBreezyDamp')
          : t('tierChallenging');

  const rawCondition = typeof weather.condition === 'string' ? weather.condition : '';
  const localizedCondition = rawCondition ? localizeWeatherCondition(rawCondition) : '';
  const conditionLabel =
    typeof localizedCondition === 'string' && localizedCondition.trim().length > 0
      ? localizedCondition
      : '—';

  const sourceLabel =
    weather.source === 'live'
      ? t('sourceLive')
      : weather.source === 'cache'
        ? t('sourceCache')
        : weather.source === 'stale-cache'
          ? t('sourceStale')
          : t('sourceFallback');

  // Circular 0-100 SVG Gauge geometry
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = normalizeZero(circumference * (1 - score / 100));

  // Hourly Rain % + Wind Gusts sparkline (up to 24 points, sanitized for non-finite inputs)
  const chartW = SPARKLINE_WIDTH;
  const chartH = SPARKLINE_HEIGHT;
  const sparkline = computeSparklineMetrics(weather?.hourly, chartW, chartH);
  const hourly = sparkline.points;

  const bestWindow =
    weather?.bestRideWindow &&
    typeof weather.bestRideWindow === 'object' &&
    !Array.isArray(weather.bestRideWindow)
      ? weather.bestRideWindow
      : null;
  const bestWindowStart =
    typeof bestWindow?.startTime === 'string' ? bestWindow.startTime.trim() : '';
  const bestWindowIdx = bestWindowStart
    ? hourly.findIndex((h) => h.time === bestWindowStart)
    : -1;
  const highlightX =
    bestWindowIdx >= 0 && hourly.length > 1
      ? Math.min(chartW, Math.max(0, (bestWindowIdx / (hourly.length - 1)) * chartW))
      : 0;
  const highlightW =
    bestWindowIdx >= 0 && hourly.length > 1
      ? Math.min(chartW - highlightX, Math.max(12, (2 / (hourly.length - 1)) * chartW))
      : 0;

  const windLinePoints = sparkline.windLinePoints;

  const extractHour = (iso?: unknown) => {
    if (typeof iso !== 'string') return '';
    const trimmed = iso.trim();
    if (!trimmed) return '';
    const m = /T(\d{2}:\d{2})/.exec(trimmed);
    return m ? m[1] : trimmed.slice(0, 5);
  };

  const tips = Array.isArray(weather?.gearTips)
    ? weather.gearTips
        .filter((tip): tip is string => typeof tip === 'string' && tip.trim().length > 0)
        .slice(0, 3)
        .map((tip) => localizeGearTip(tip))
        .filter((tip): tip is string => typeof tip === 'string' && tip.trim().length > 0)
    : [];

  return (
    <section
      aria-label={t('rideabilityBadge')}
      aria-busy={isLoading ? true : undefined}
      className={`col-span-12 lg:col-span-5 border p-4 sm:p-5 rounded-3xl relative overflow-hidden transition-colors flex flex-col justify-between gap-3 ${
        isDark
          ? 'bg-gradient-to-br from-blue-950/45 via-slate-900/70 to-emerald-950/40 border-blue-500/30 text-white'
          : 'bg-gradient-to-br from-blue-50 via-white to-emerald-50 border-blue-200 text-slate-900 shadow-sm'
      }`}
    >
      {/* Top Row: Gauge + Current Weather + Flow Impact */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {/* 0-100 Radial Rideability Gauge */}
          <div
            className="relative w-20 h-20 shrink-0 flex items-center justify-center"
            role="img"
            aria-label={`${t('rideabilityScoreLabel')}: ${score}/100 (${tierLabel})`}
          >
            <svg viewBox="0 0 84 84" className="w-20 h-20 -rotate-90" aria-hidden="true">
              <circle
                cx="42"
                cy="42"
                r={radius}
                fill="none"
                stroke={isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.1)'}
                strokeWidth="7"
              />
              <circle
                cx="42"
                cy="42"
                r={radius}
                fill="none"
                stroke={tierStyles.stroke}
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                className="transition-all duration-700 ease-out"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className={`text-xl font-black leading-none tabular-nums ${tierStyles.text}`}>
                {score}
              </span>
              <span className="text-[8px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
                /100
              </span>
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="px-2 py-0.5 bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300 text-[9px] font-bold rounded-full uppercase tracking-wider flex items-center gap-1">
                <CloudSun size={10} aria-hidden="true" /> {t('rideabilityBadge')}
              </span>
              <span
                className={`px-1.5 py-0.5 text-[9px] font-bold rounded-full border ${
                  weather?.stale
                    ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
                    : 'bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-500/10 dark:text-slate-300 dark:border-slate-500/20'
                }`}
              >
                {sourceLabel}
              </span>
              <button
                type="button"
                onClick={handleRefresh}
                aria-busy={isLoading ? true : undefined}
                className="text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white min-w-[24px] min-h-[24px] inline-flex items-center justify-center rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:focus-visible:ring-emerald-400"
                title={t('refreshWeather')}
                aria-label={t('refreshWeather')}
              >
                <RefreshCw size={12} aria-hidden="true" className={isLoading ? 'animate-spin' : ''} />
              </button>
            </div>

            <div className="flex items-baseline gap-2 mt-1 flex-wrap">
              <h2 className="text-lg font-black leading-tight tabular-nums">
                {t('cityBrussels')} — {safeTemperature}°C
              </h2>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${tierStyles.badge}`}>
                {tierLabel}
              </span>
            </div>

            <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mt-0.5">
              {conditionLabel}
            </p>

            <div className="flex items-center gap-3 mt-1 text-[10px] text-slate-600 dark:text-slate-300 flex-wrap tabular-nums">
              <span className="flex items-center gap-1">
                <Wind size={11} className="text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                {t('windLabel')}: <strong>{safeWindSpeed} km/h</strong>
                {safeWindGusts > 0 ? ` (${t('gustsLabel')} ${safeWindGusts})` : ''}
              </span>
              <span className="flex items-center gap-1">
                <Droplets size={11} className="text-blue-700 dark:text-blue-400" aria-hidden="true" />
                {t('humidityLabel')}: <strong>{safeHumidity}%</strong>
              </span>
            </div>
          </div>
        </div>

        <div
          className={`p-2 rounded-xl border text-center shrink-0 ${
            isDark
              ? 'bg-emerald-500/10 border-emerald-500/30'
              : 'bg-emerald-100/80 border-emerald-300'
          }`}
        >
          <p className="text-[9px] text-slate-600 dark:text-slate-300 uppercase font-bold">
            {t('flowImpact')}
          </p>
          <p className="text-sm font-black text-emerald-700 dark:text-emerald-400 tabular-nums">
            {safeImpactPct}
          </p>
        </div>
      </div>

      {/* Best 2-Hour Ride Window */}
      <div
        className={`rounded-2xl px-3 py-2 border flex items-center justify-between gap-2 flex-wrap ${
          isDark ? 'bg-black/30 border-white/10' : 'bg-white/80 border-slate-200'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Clock size={14} className="text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-[9px] uppercase tracking-wider font-bold text-slate-600 dark:text-slate-300">
              {t('bestRideWindow')}
            </p>
            {bestWindow ? (
              <p className="text-xs font-black truncate tabular-nums">
                {(() => {
                  const updatedTrimmed = typeof weather.updatedAt === 'string' ? weather.updatedAt.trim() : '';
                  const windowDate = /^\d{4}-\d{2}-\d{2}/.exec(bestWindowStart)?.[0] ?? '';
                  const updatedDate = /^\d{4}-\d{2}-\d{2}/.exec(updatedTrimmed)?.[0] ?? '';
                  return windowDate && updatedDate && windowDate > updatedDate
                    ? `${t('tomorrowPrefix')} `
                    : '';
                })()}
                {sanitizeLabel(bestWindow.startLabel)}–{sanitizeLabel(bestWindow.endLabel)}{' '}
                <span className="font-semibold text-slate-600 dark:text-slate-300">
                  ({typeof bestWindow.avgTemperature === 'number' && Number.isFinite(bestWindow.avgTemperature) ? normalizeZero(bestWindow.avgTemperature) : '—'}°C ·{' '}
                  {normalizeZero(Math.round(toClampedFinite(bestWindow.maxPrecipitationProbability, 0, 100)))}% {t('rainChance')} ·{' '}
                  {toNonNegativeFinite(bestWindow.maxWindGusts)} km/h)
                </span>
              </p>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-300">{t('noRideWindow')}</p>
            )}
          </div>
        </div>
        {bestWindow && (
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-black border shrink-0 tabular-nums ${
              getTierStyles(bestWindow.tier).badge
            }`}
          >
            {normalizeZero(Math.round(toClampedFinite(bestWindow.score, 0, 100)))}/100
          </span>
        )}
      </div>

      {/* Hourly Rain % & Wind Gusts Sparkline */}
      {hourly.length > 1 && (
        <div
          className={`rounded-2xl px-3 py-2 border ${
            isDark ? 'bg-black/25 border-white/10' : 'bg-white/75 border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between text-[9px] uppercase font-bold text-slate-600 dark:text-slate-300 mb-1">
            <span>{t('hourlyForecastTitle')}</span>
            <span className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400">
                <span className="w-2 h-2 rounded-sm bg-sky-500/80 inline-block" aria-hidden="true" /> % {t('rainChance')}
              </span>
              <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                <span className="w-2.5 h-0.5 bg-amber-600 dark:bg-amber-400 inline-block" aria-hidden="true" /> km/h
              </span>
            </span>
          </div>

          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="w-full h-12 overflow-visible"
            role="img"
            aria-label={`${t('hourlyForecastTitle')}: ${Math.round(sparkline.maxRainPct)}% max ${t('rainChance')}, ${Math.round(sparkline.maxGusts)} km/h max ${t('gustsLabel')}`}
          >
            <title>{t('hourlyForecastTitle')}</title>
            {/* Highlight Best 2-Hour Window */}
            {bestWindowIdx >= 0 && hourly.length > 1 && (
              <rect
                x={highlightX}
                y={0}
                width={highlightW}
                height={chartH}
                rx={3}
                fill={isDark ? 'rgba(16,185,129,0.18)' : 'rgba(16,185,129,0.16)'}
              />
            )}

            {/* Rain probability bars */}
            {hourly.map((pt, idx) => {
              const barW = Math.max(3, chartW / hourly.length - 2);
              const x = (idx / hourly.length) * chartW;
              const h = (Math.min(100, Math.max(0, pt.precipitationProbability)) / 100) * (chartH - 6);
              const barH = Math.max(1.5, h);
              return (
                <rect
                  key={`${pt.time}-${idx}`}
                  x={x}
                  y={chartH - barH}
                  width={barW}
                  height={barH}
                  rx={1}
                  fill="rgba(56,189,248,0.55)"
                />
              );
            })}

            {/* Wind gusts polyline */}
            <polyline
              fill="none"
              stroke="#f59e0b"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={windLinePoints}
            />
          </svg>

          <div className="flex justify-between text-[9px] font-mono text-slate-600 dark:text-slate-300 mt-0.5">
            <span>{extractHour(hourly[0]?.time)}</span>
            <span>{extractHour(hourly[Math.floor(hourly.length / 2)]?.time)}</span>
            <span>{extractHour(hourly[hourly.length - 1]?.time)}</span>
          </div>
        </div>
      )}

      {/* Actionable Cyclist Gear Tips */}
      {tips.length > 0 && (
        <div className="space-y-1">
          <p className="text-[9px] uppercase tracking-wider font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
            <ShieldCheck size={11} className="text-emerald-700 dark:text-emerald-400" aria-hidden="true" /> {t('gearTipsTitle')}
          </p>
          <ul className="space-y-1">
            {tips.map((tip, idx) => (
              <li
                key={idx}
                className={`text-[11px] leading-snug px-2.5 py-1.5 rounded-xl border ${
                  isDark
                    ? 'bg-white/[0.04] border-white/10 text-slate-200'
                    : 'bg-white/90 border-slate-200/80 text-slate-700'
                }`}
              >
                {tip}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Provenance & Timestamp Footer */}
      <div className="pt-2 border-t border-slate-500/15 flex items-center justify-between gap-2 flex-wrap text-[10px] text-slate-600 dark:text-slate-300 tabular-nums">
        <span>
          {weather.source === 'fallback'
            ? `${t('weatherFallbackProvenance')} · ${formatObservedAt(weather.updatedAt)}`
            : `${sourceLabel} · ${t('weatherProvenance', { time: formatObservedAt(weather.updatedAt) })}`}
        </span>
      </div>
    </section>
  );
};
