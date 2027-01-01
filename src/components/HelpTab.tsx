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
import type { TranslationKey } from '../i18n/translations';
import { trackEvent } from '../services/analytics';

export interface HelpEndpointLink {
  href: string;
  labelKey: TranslationKey;
  external: boolean;
  download?: string;
  eventName: 'cta_click' | 'data_export';
  ctaId?: string;
  exportFormat?: string;
  linkClassName: string;
  iconClassName: string;
  icon: 'external' | 'download' | 'activity' | 'weather' | 'docs';
}

export const HELP_ENDPOINTS: readonly HelpEndpointLink[] = [
  {
    href: 'https://bike.brussels/',
    labelKey: 'helpEpBikeBrussels',
    external: true,
    eventName: 'cta_click',
    ctaId: 'help_bike_brussels',
    linkClassName:
      'hover:border-emerald-600 text-slate-800 dark:text-slate-200 focus-visible:ring-emerald-600 dark:focus-visible:ring-emerald-400',
    iconClassName: 'text-emerald-700 dark:text-emerald-400',
    icon: 'external',
  },
  {
    href: 'https://data.mobility.brussels/en/info/rt_counting/',
    labelKey: 'helpEpMobility',
    external: true,
    eventName: 'cta_click',
    ctaId: 'help_mobility_opendata',
    linkClassName:
      'hover:border-emerald-600 text-slate-800 dark:text-slate-200 focus-visible:ring-emerald-600 dark:focus-visible:ring-emerald-400',
    iconClassName: 'text-emerald-700 dark:text-emerald-400',
    icon: 'external',
  },
  {
    href: '/api/export.csv',
    labelKey: 'helpEpLiveCsv',
    external: false,
    download: 'brussels-bike-counters-live.csv',
    eventName: 'data_export',
    exportFormat: 'csv_live',
    linkClassName:
      'hover:border-emerald-600 text-emerald-700 dark:text-emerald-400 focus-visible:ring-emerald-600 dark:focus-visible:ring-emerald-400',
    iconClassName: 'text-emerald-700 dark:text-emerald-400',
    icon: 'download',
  },
  {
    href: '/api/healthz',
    labelKey: 'helpEpHealthz',
    external: true,
    eventName: 'cta_click',
    ctaId: 'help_api_healthz',
    linkClassName:
      'hover:border-cyan-600 text-cyan-700 dark:text-cyan-400 focus-visible:ring-cyan-600 dark:focus-visible:ring-cyan-400',
    iconClassName: 'text-cyan-700 dark:text-cyan-400',
    icon: 'activity',
  },
  {
    href: '/api/corridors',
    labelKey: 'helpEpCorridors',
    external: true,
    eventName: 'cta_click',
    ctaId: 'help_api_corridors',
    linkClassName:
      'hover:border-blue-600 text-blue-700 dark:text-blue-400 focus-visible:ring-blue-600 dark:focus-visible:ring-blue-400',
    iconClassName: 'text-blue-700 dark:text-blue-400',
    icon: 'external',
  },
  {
    href: '/api/weather',
    labelKey: 'helpEpWeather',
    external: true,
    eventName: 'cta_click',
    ctaId: 'help_api_weather',
    linkClassName:
      'hover:border-amber-600 text-amber-800 dark:text-amber-400 focus-visible:ring-amber-600 dark:focus-visible:ring-amber-400',
    iconClassName: 'text-amber-700 dark:text-amber-400',
    icon: 'weather',
  },
  {
    href: 'https://johndoe.be/lab/bbc/',
    labelKey: 'helpEpLab',
    external: true,
    eventName: 'cta_click',
    ctaId: 'help_ben_baudart',
    linkClassName:
      'hover:border-emerald-600 text-slate-800 dark:text-slate-200 focus-visible:ring-emerald-600 dark:focus-visible:ring-emerald-400',
    iconClassName: 'text-emerald-700 dark:text-emerald-400',
    icon: 'external',
  },
  {
    href: '/docs',
    labelKey: 'helpEpSwagger',
    external: true,
    eventName: 'cta_click',
    ctaId: 'help_swagger_docs',
    linkClassName:
      'hover:border-blue-600 text-blue-700 dark:text-blue-400 focus-visible:ring-blue-600 dark:focus-visible:ring-blue-400',
    iconClassName: 'text-blue-700 dark:text-blue-400',
    icon: 'docs',
  },
] as const;

const NEW_TAB_HINT_LABELS = {
  en: 'Opens in a new tab',
  fr: 'Ouvre dans un nouvel onglet',
  nl: 'Opent in een nieuw tabblad',
} as const;

/**
 * Validate HelpTab endpoint URLs, allowing only single-slash relative paths
 * and HTTPS URLs while rejecting unsafe schemes, protocol-relative URLs, and control characters.
 */
export function toSafeHelpHref(rawHref: unknown): string {
  if (typeof rawHref !== 'string') return '#';
  const trimmed = rawHref.trim();
  if (!trimmed || /[\u0000-\u001F\u007F-\u009F]/.test(trimmed)) return '#';
  if (trimmed.includes('\\')) return '#';
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? '#' : trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '#';
    if (parsed.username || parsed.password || /^https?:\/\/[^/?#]*@/i.test(trimmed)) return '#';
    return trimmed;
  } catch {
    return '#';
  }
}

function renderEndpointIcon(icon: HelpEndpointLink['icon'], className: string) {
  const cls = `${className} shrink-0`;
  switch (icon) {
    case 'download':
      return <Download size={14} aria-hidden="true" className={cls} />;
    case 'activity':
      return <Activity size={14} aria-hidden="true" className={cls} />;
    case 'weather':
      return <CloudSun size={14} aria-hidden="true" className={cls} />;
    case 'docs':
      return <BookOpen size={14} aria-hidden="true" className={cls} />;
    default:
      return <ExternalLink size={14} aria-hidden="true" className={cls} />;
  }
}

export function HelpTab({ isDark, cardBgClass }: { isDark: boolean; cardBgClass: string }) {
  const { t, lang } = useI18n();
  const safeCardBgClass = typeof cardBgClass === 'string' ? cardBgClass : '';
  const subTextClass = isDark ? 'text-slate-300' : 'text-slate-700 font-medium';
  const descTextClass = isDark ? 'text-slate-400' : 'text-slate-600 font-medium';
  const newTabHint = Object.prototype.hasOwnProperty.call(NEW_TAB_HINT_LABELS, lang)
    ? NEW_TAB_HINT_LABELS[lang as keyof typeof NEW_TAB_HINT_LABELS]
    : NEW_TAB_HINT_LABELS.en;
  const newTabHintId = 'help-new-tab-hint';

  return (
    <section
      aria-label={t('helpTitle')}
      className={`flex-1 border rounded-3xl p-4 sm:p-8 flex flex-col transition-colors ${safeCardBgClass} min-h-0 overflow-y-auto custom-scrollbar`}
    >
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
      <nav
        aria-labelledby="help-endpoints-heading"
        className={`p-5 sm:p-6 rounded-2xl border mt-auto ${isDark ? 'bg-black/30 border-white/10' : 'bg-slate-100 border-slate-200'}`}
      >
        <h2
          id="help-endpoints-heading"
          className="font-bold text-sm uppercase tracking-wider mb-3 flex items-center gap-2"
        >
          <Database size={16} className="text-emerald-700 dark:text-emerald-400" aria-hidden="true" /> {t('helpEndpointsTitle')}
        </h2>
        <span id={newTabHintId} className="sr-only">
          {newTabHint}
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {HELP_ENDPOINTS.map((endpoint) => {
            const safeHref = toSafeHelpHref(endpoint.href);
            const isExternal = endpoint.external && safeHref !== '#';
            return (
              <a
                key={endpoint.labelKey}
                href={safeHref}
                target={isExternal ? '_blank' : undefined}
                rel={isExternal ? 'noopener noreferrer' : undefined}
                aria-describedby={isExternal ? newTabHintId : undefined}
                download={safeHref !== '#' ? endpoint.download : undefined}
                onClick={() => {
                  if (endpoint.eventName === 'data_export') {
                    trackEvent('data_export', {
                      export_format: endpoint.exportFormat ?? 'csv_live',
                      tab_name: 'help',
                    });
                  } else {
                    trackEvent('cta_click', {
                      cta_id: endpoint.ctaId ?? endpoint.labelKey,
                      tab_name: 'help',
                    });
                  }
                }}
                className={`flex items-center justify-between p-3 min-h-[44px] rounded-xl border bg-white dark:bg-black/20 transition-colors font-bold focus-visible:outline-none focus-visible:ring-2 ${endpoint.linkClassName}`}
              >
                <span>{t(endpoint.labelKey)}</span>
                {renderEndpointIcon(endpoint.icon, endpoint.iconClassName)}
              </a>
            );
          })}
        </div>
      </nav>

    </section>
  );
}
