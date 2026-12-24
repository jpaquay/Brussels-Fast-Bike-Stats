import React from 'react';
import { CloudSun, Wind, Droplets, RefreshCw, Clock, ShieldCheck } from 'lucide-react';
import type { BrusselsWeatherReport, RideabilityTier } from '../services/weatherEngine';
import { useI18n } from '../i18n/useI18n';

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
        stroke: '#10b981',
        text: 'text-emerald-600 dark:text-emerald-400',
        badge: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
      };
    case 'Good':
      return {
        stroke: '#0ea5e9',
        text: 'text-sky-600 dark:text-sky-400',
        badge: 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30',
      };
    case 'Breezy/Damp':
      return {
        stroke: '#f59e0b',
        text: 'text-amber-600 dark:text-amber-400',
        badge: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
      };
    default:
      return {
        stroke: '#f43f5e',
        text: 'text-rose-600 dark:text-rose-400',
        badge: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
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
    if (!raw) return '—';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    const locale = lang === 'fr' ? 'fr-BE' : lang === 'nl' ? 'nl-BE' : 'en-GB';
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Europe/Brussels',
    }).format(d);
  };

  if (!weather) {
    return (
      <div
        className={`col-span-12 lg:col-span-5 border p-4 sm:p-5 rounded-3xl relative overflow-hidden transition-colors flex flex-col justify-between gap-3 ${
          isDark
            ? 'bg-gradient-to-br from-blue-950/45 via-slate-900/70 to-emerald-950/40 border-blue-500/30 text-white'
            : 'bg-gradient-to-br from-blue-50 via-white to-emerald-50 border-blue-200 text-slate-900 shadow-sm'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="px-2 py-0.5 bg-blue-500/20 text-blue-600 dark:text-blue-400 text-[9px] font-bold rounded-full uppercase tracking-wider flex items-center gap-1">
            <CloudSun size={10} /> {t('rideabilityBadge')}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            className="text-slate-400 hover:text-slate-900 dark:hover:text-white p-1 transition-colors cursor-pointer flex items-center gap-1 text-[10px] font-bold"
            title={t('refreshWeather')}
            aria-label={t('refreshWeather')}
          >
            <RefreshCw size={11} className={isLoading ? 'animate-spin' : ''} />
            <span>{t('staleDataRetry')}</span>
          </button>
        </div>

        {isLoading ? (
          <div className="space-y-3 py-4 animate-pulse" role="status" aria-label={t('weatherLoading')}>
            <div className="flex items-center gap-3">
              <div className="w-20 h-20 rounded-full bg-slate-500/15 shrink-0" />
              <div className="space-y-2 flex-1">
                <div className="h-5 w-36 rounded-lg bg-slate-500/15" />
                <div className="h-3.5 w-48 rounded-lg bg-slate-500/15" />
              </div>
            </div>
            <div className="h-10 rounded-2xl bg-slate-500/15" />
            <div className="h-14 rounded-2xl bg-slate-500/15" />
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {t('weatherLoading')}
            </p>
          </div>
        ) : (
          <div className="py-6 space-y-2">
            <h2 className="text-base font-black">{t('weatherUnavailable')}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('weatherProvenance', { time: '—' })}
            </p>
          </div>
        )}
      </div>
    );
  }

  const score = Math.max(0, Math.min(100, Math.round(weather.rideabilityScore)));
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

  const conditionLabel = localizeWeatherCondition(weather.condition);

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
  const dashOffset = circumference * (1 - score / 100);

  // Hourly Rain % + Wind Gusts sparkline (up to 24 points)
  const hourly = Array.isArray(weather?.hourly) ? weather.hourly.slice(0, 24) : [];
  const chartW = 260;
  const chartH = 52;
  const maxGusts = Math.max(40, ...hourly.map((h) => h.windGusts || 0));

  const bestWindowStart = weather?.bestRideWindow?.startTime;
  const bestWindowIdx = bestWindowStart
    ? hourly.findIndex((h) => h.time === bestWindowStart)
    : -1;

  const windLinePoints = hourly
    .map((pt, idx) => {
      const x = hourly.length > 1 ? (idx / (hourly.length - 1)) * chartW : chartW / 2;
      const y = chartH - (Math.min(maxGusts, Math.max(0, pt.windGusts)) / maxGusts) * (chartH - 8) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const extractHour = (iso?: string) => {
    if (!iso) return '';
    const m = /T(\d{2}:\d{2})/.exec(iso);
    return m ? m[1] : iso.slice(0, 5);
  };

  const tips = Array.isArray(weather?.gearTips)
    ? weather.gearTips.slice(0, 3).map((tip) => localizeGearTip(tip))
    : [];

  return (
    <div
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
            <svg viewBox="0 0 84 84" className="w-20 h-20 -rotate-90">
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
              <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400 mt-0.5 tabular-nums">
                /100
              </span>
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="px-2 py-0.5 bg-blue-500/20 text-blue-600 dark:text-blue-400 text-[9px] font-bold rounded-full uppercase tracking-wider flex items-center gap-1">
                <CloudSun size={10} /> {t('rideabilityBadge')}
              </span>
              <span
                className={`px-1.5 py-0.5 text-[9px] font-bold rounded-full border ${
                  weather?.stale
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
                    : 'bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-500/20'
                }`}
              >
                {sourceLabel}
              </span>
              <button
                type="button"
                onClick={onRefresh}
                className="text-slate-400 hover:text-slate-900 dark:hover:text-white p-0.5 transition-colors cursor-pointer"
                title={t('refreshWeather')}
                aria-label={t('refreshWeather')}
              >
                <RefreshCw size={11} className={isLoading ? 'animate-spin' : ''} />
              </button>
            </div>

            <div className="flex items-baseline gap-2 mt-1 flex-wrap">
              <h2 className="text-lg font-black leading-tight tabular-nums">
                {t('cityBrussels')} — {weather.temperature}°C
              </h2>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${tierStyles.badge}`}>
                {tierLabel}
              </span>
            </div>

            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mt-0.5">
              {conditionLabel}
            </p>

            <div className="flex items-center gap-3 mt-1 text-[10px] text-slate-500 dark:text-slate-400 flex-wrap tabular-nums">
              <span className="flex items-center gap-1">
                <Wind size={11} className="text-emerald-500" />
                {t('windLabel')}: <strong>{weather.windSpeed} km/h</strong>
                {weather.windGusts ? ` (${t('gustsLabel')} ${weather.windGusts})` : ''}
              </span>
              <span className="flex items-center gap-1">
                <Droplets size={11} className="text-blue-500" />
                {t('humidityLabel')}: <strong>{weather.humidity}%</strong>
              </span>
            </div>
          </div>
        </div>

        <div
          className={`p-2 rounded-xl border text-center shrink-0 ${
            isDark
              ? 'bg-emerald-500/10 border-emerald-500/30'
              : 'bg-emerald-100/70 border-emerald-200'
          }`}
        >
          <p className="text-[9px] text-slate-500 dark:text-slate-400 uppercase font-bold">
            {t('flowImpact')}
          </p>
          <p className="text-sm font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
            {weather.impactPct}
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
          <Clock size={14} className="text-emerald-500 shrink-0" />
          <div className="min-w-0">
            <p className="text-[9px] uppercase tracking-wider font-bold text-slate-400">
              {t('bestRideWindow')}
            </p>
            {weather?.bestRideWindow ? (
              <p className="text-xs font-black truncate tabular-nums">
                {weather.bestRideWindow.startTime?.slice(0, 10) &&
                  weather.updatedAt?.slice(0, 10) &&
                  weather.bestRideWindow.startTime.slice(0, 10) > weather.updatedAt.slice(0, 10)
                  ? `${t('tomorrowPrefix')} `
                  : ''}
                {weather.bestRideWindow.startLabel}–{weather.bestRideWindow.endLabel}{' '}
                <span className="font-semibold text-slate-500 dark:text-slate-400">
                  ({weather.bestRideWindow.avgTemperature}°C ·{' '}
                  {weather.bestRideWindow.maxPrecipitationProbability}% {t('rainChance')} ·{' '}
                  {weather.bestRideWindow.maxWindGusts} km/h)
                </span>
              </p>
            ) : (
              <p className="text-xs text-slate-400">{t('noRideWindow')}</p>
            )}
          </div>
        </div>
        {weather?.bestRideWindow && (
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-black border shrink-0 tabular-nums ${
              getTierStyles(weather.bestRideWindow.tier).badge
            }`}
          >
            {weather.bestRideWindow.score}/100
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
          <div className="flex items-center justify-between text-[9px] uppercase font-bold text-slate-400 mb-1">
            <span>{t('hourlyForecastTitle')}</span>
            <span className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 text-sky-500">
                <span className="w-2 h-2 rounded-sm bg-sky-400/70 inline-block" /> % {t('rainChance')}
              </span>
              <span className="inline-flex items-center gap-1 text-amber-500">
                <span className="w-2.5 h-0.5 bg-amber-500 inline-block" /> km/h
              </span>
            </span>
          </div>

          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="w-full h-12 overflow-visible"
            role="img"
            aria-label={t('hourlyForecastTitle')}
          >
            <title>{t('hourlyForecastTitle')}</title>
            {/* Highlight Best 2-Hour Window */}
            {bestWindowIdx >= 0 && hourly.length > 1 && (
              <rect
                x={(bestWindowIdx / (hourly.length - 1)) * chartW}
                y={0}
                width={Math.max(12, (2 / (hourly.length - 1)) * chartW)}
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
              return (
                <rect
                  key={pt.time}
                  x={x}
                  y={chartH - h}
                  width={barW}
                  height={Math.max(1.5, h)}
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

          <div className="flex justify-between text-[9px] font-mono text-slate-400 mt-0.5">
            <span>{extractHour(hourly[0]?.time)}</span>
            <span>{extractHour(hourly[Math.floor(hourly.length / 2)]?.time)}</span>
            <span>{extractHour(hourly[hourly.length - 1]?.time)}</span>
          </div>
        </div>
      )}

      {/* Actionable Cyclist Gear Tips */}
      {tips.length > 0 && (
        <div className="space-y-1">
          <p className="text-[9px] uppercase tracking-wider font-bold text-slate-400 flex items-center gap-1">
            <ShieldCheck size={11} className="text-emerald-500" /> {t('gearTipsTitle')}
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
      <div className="pt-2 border-t border-slate-500/15 flex items-center justify-between gap-2 flex-wrap text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
        <span>
          {weather.source === 'fallback'
            ? `${t('weatherFallbackProvenance')} · ${formatObservedAt(weather.updatedAt)}`
            : `${sourceLabel} · ${t('weatherProvenance', { time: formatObservedAt(weather.updatedAt) })}`}
        </span>
      </div>
    </div>
  );
};
