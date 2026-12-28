import React from 'react';
import {
  HelpCircle,
  MapPin,
  Calendar,
  CheckCircle,
  CloudSun,
  BookOpen,
  Database,
  ExternalLink,
  Mic,
  Download,
  Activity,
} from 'lucide-react';
import { useI18n } from '../i18n/useI18n';
import { trackEvent } from '../services/analytics';

export function HelpTab({ isDark, cardBgClass }: { isDark: boolean; cardBgClass: string }) {
  const { t } = useI18n();
  const subTextClass = isDark ? 'text-slate-300' : 'text-slate-700 font-medium';
  const descTextClass = isDark ? 'text-slate-400' : 'text-slate-600 font-medium';

  return (
    <div className={`flex-1 border rounded-3xl p-4 sm:p-8 flex flex-col transition-colors ${cardBgClass} min-h-0 overflow-y-auto custom-scrollbar`}>
      {/* Header */}
      <div className="flex items-center gap-3 pb-6 border-b border-slate-500/20">
        <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 flex items-center justify-center font-bold shrink-0">
          <HelpCircle size={26} aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-xl sm:text-2xl font-black">{t('helpTitle')}</h1>
          <p className={`text-sm mt-0.5 ${descTextClass}`}>{t('helpSubtitle')}</p>
        </div>
      </div>

      {/* Core Journeys Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 my-8">

        {/* Journey 1: Main Dashboard & Smart Rideability Weather */}
        <div className={`p-5 sm:p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-blue-500/20 text-blue-700 dark:text-blue-400">
              <CloudSun size={18} aria-hidden="true" />
            </div>
            <h2 className="font-bold text-base">{t('helpJ1Title')}</h2>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ1B1Title')}</strong> {t('helpJ1B1Body')}</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ1B2Title')}</strong> {t('helpJ1B2Body')}</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ1B3Title')}</strong> {t('helpJ1B3Body')}</span>
            </li>
          </ul>
        </div>

        {/* Journey 2: Interactive Map & Corridor Intelligence */}
        <div className={`p-5 sm:p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-emerald-500/20 text-emerald-700 dark:text-emerald-400">
              <MapPin size={18} aria-hidden="true" />
            </div>
            <h2 className="font-bold text-base">{t('helpJ2Title')}</h2>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ2B1Title')}</strong> {t('helpJ2B1Body')}</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ2B2Title')}</strong> {t('helpJ2B2Body')}</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ2B3Title')}</strong> {t('helpJ2B3Body')}</span>
            </li>
          </ul>
        </div>

        {/* Journey 3: Interactive Analytics Explorer & CSV Exports */}
        <div className={`p-5 sm:p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-400">
              <Calendar size={18} aria-hidden="true" />
            </div>
            <h2 className="font-bold text-base">{t('helpJ3Title')}</h2>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ3B1Title')}</strong> {t('helpJ3B1Body')}</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ3B2Title')}</strong> {t('helpJ3B2Body')}</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ3B3Title')}</strong> {t('helpJ3B3Body')}</span>
            </li>
          </ul>
        </div>

        {/* Journey 4: Gracq Voice 2.0, AI Co-Pilot & Platform API */}
        <div className={`p-5 sm:p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-purple-500/20 text-purple-700 dark:text-purple-400">
              <Mic size={18} aria-hidden="true" />
            </div>
            <h2 className="font-bold text-base">{t('helpJ4Title')}</h2>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ4B1Title')}</strong> {t('helpJ4B1Body')}</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ4B2Title')}</strong> {t('helpJ4B2Body')}</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} aria-hidden="true" className="text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" />
              <span><strong>{t('helpJ4B3Title')}</strong> {t('helpJ4B3Body')}</span>
            </li>
          </ul>
        </div>

      </div>

      {/* Data Sources & Quick Endpoints */}
      <div className={`p-5 sm:p-6 rounded-2xl border mt-auto ${isDark ? 'bg-black/30 border-white/10' : 'bg-slate-100 border-slate-200'}`}>
        <h2 className="font-bold text-sm uppercase tracking-wider mb-3 flex items-center gap-2">
          <Database size={16} className="text-emerald-700 dark:text-emerald-400" aria-hidden="true" /> {t('helpEndpointsTitle')}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <a
            href="https://bike.brussels/"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('cta_click', { cta_id: 'help_bike_brussels', tab_name: 'help' })}
            className="flex items-center justify-between p-3 min-h-[44px] rounded-xl border bg-white dark:bg-black/20 hover:border-emerald-600 transition-colors font-bold text-slate-800 dark:text-slate-200"
          >
            <span>{t('helpEpBikeBrussels')}</span>
            <ExternalLink size={14} aria-hidden="true" className="text-emerald-700 dark:text-emerald-400 shrink-0" />
          </a>
          <a
            href="https://data.mobility.brussels/en/info/rt_counting/"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('cta_click', { cta_id: 'help_mobility_opendata', tab_name: 'help' })}
            className="flex items-center justify-between p-3 min-h-[44px] rounded-xl border bg-white dark:bg-black/20 hover:border-emerald-600 transition-colors font-bold text-slate-800 dark:text-slate-200"
          >
            <span>{t('helpEpMobility')}</span>
            <ExternalLink size={14} aria-hidden="true" className="text-emerald-700 dark:text-emerald-400 shrink-0" />
          </a>
          <a
            href="/api/export.csv"
            download="brussels-bike-counters-live.csv"
            onClick={() => trackEvent('data_export', { export_format: 'csv_live', tab_name: 'help' })}
            className="flex items-center justify-between p-3 min-h-[44px] rounded-xl border bg-white dark:bg-black/20 hover:border-emerald-600 transition-colors font-bold text-emerald-700 dark:text-emerald-400"
          >
            <span>{t('helpEpLiveCsv')}</span>
            <Download size={14} aria-hidden="true" className="text-emerald-700 dark:text-emerald-400 shrink-0" />
          </a>
          <a
            href="/api/healthz"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('cta_click', { cta_id: 'help_api_healthz', tab_name: 'help' })}
            className="flex items-center justify-between p-3 min-h-[44px] rounded-xl border bg-white dark:bg-black/20 hover:border-cyan-600 transition-colors font-bold text-cyan-700 dark:text-cyan-400"
          >
            <span>{t('helpEpHealthz')}</span>
            <Activity size={14} aria-hidden="true" className="text-cyan-700 dark:text-cyan-400 shrink-0" />
          </a>
          <a
            href="/api/corridors"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('cta_click', { cta_id: 'help_api_corridors', tab_name: 'help' })}
            className="flex items-center justify-between p-3 min-h-[44px] rounded-xl border bg-white dark:bg-black/20 hover:border-blue-600 transition-colors font-bold text-blue-700 dark:text-blue-400"
          >
            <span>{t('helpEpCorridors')}</span>
            <ExternalLink size={14} aria-hidden="true" className="text-blue-700 dark:text-blue-400 shrink-0" />
          </a>
          <a
            href="/api/weather"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('cta_click', { cta_id: 'help_api_weather', tab_name: 'help' })}
            className="flex items-center justify-between p-3 min-h-[44px] rounded-xl border bg-white dark:bg-black/20 hover:border-amber-600 transition-colors font-bold text-amber-800 dark:text-amber-400"
          >
            <span>{t('helpEpWeather')}</span>
            <CloudSun size={14} aria-hidden="true" className="text-amber-700 dark:text-amber-400 shrink-0" />
          </a>
          <a
            href="https://johndoe.be/lab/bbc/"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('cta_click', { cta_id: 'help_ben_baudart', tab_name: 'help' })}
            className="flex items-center justify-between p-3 min-h-[44px] rounded-xl border bg-white dark:bg-black/20 hover:border-emerald-600 transition-colors font-bold text-slate-800 dark:text-slate-200"
          >
            <span>{t('helpEpLab')}</span>
            <ExternalLink size={14} aria-hidden="true" className="text-emerald-700 dark:text-emerald-400 shrink-0" />
          </a>
          <a
            href="/docs"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('cta_click', { cta_id: 'help_swagger_docs', tab_name: 'help' })}
            className="flex items-center justify-between p-3 min-h-[44px] rounded-xl border bg-white dark:bg-black/20 hover:border-blue-600 transition-colors font-bold text-blue-700 dark:text-blue-400"
          >
            <span>{t('helpEpSwagger')}</span>
            <BookOpen size={14} aria-hidden="true" className="text-blue-700 dark:text-blue-400 shrink-0" />
          </a>
        </div>
      </div>

    </div>
  );
}
