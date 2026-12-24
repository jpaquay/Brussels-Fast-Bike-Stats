import React, { useEffect } from 'react';
import { openApiSpec } from '../data/swaggerDocs';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/translations';
import { trackEvent } from '../services/analytics';

export interface PlatformEndpointDoc {
  method: 'GET' | 'POST' | 'WS';
  path: string;
  summaryKey: TranslationKey;
  badgeKey: TranslationKey;
}

export const PLATFORM_ENDPOINT_HIGHLIGHTS: readonly PlatformEndpointDoc[] = [
  {
    method: 'GET',
    path: '/api/weather',
    summaryKey: 'docsEpWeatherSummary',
    badgeKey: 'docsBadgeWave2',
  },
  {
    method: 'GET',
    path: '/api/corridors',
    summaryKey: 'docsEpCorridorsSummary',
    badgeKey: 'docsBadgeWave2',
  },
  {
    method: 'GET',
    path: '/api/export.csv',
    summaryKey: 'docsEpExportCsvSummary',
    badgeKey: 'docsBadgeOpenData',
  },
  {
    method: 'GET',
    path: '/api/healthz',
    summaryKey: 'docsEpHealthzSummary',
    badgeKey: 'docsBadgeOps',
  },
  {
    method: 'GET',
    path: '/api/aggregated-stats',
    summaryKey: 'docsEpAggregatedSummary',
    badgeKey: 'docsBadgeAnalytics',
  },
  {
    method: 'WS',
    path: '/live',
    summaryKey: 'docsEpLiveVoiceSummary',
    badgeKey: 'docsBadgeVoice2',
  },
] as const;

export function DocsTab({ isDark, cardBgClass }: { isDark: boolean; cardBgClass: string }) {
  const { t } = useI18n();

  useEffect(() => {
    function initSwagger() {
      if ((window as any).SwaggerUIBundle && (window as any).SwaggerUIStandalonePreset) {
        (window as any).SwaggerUIBundle({
          spec: openApiSpec,
          dom_id: '#swagger-ui-spa-container',
          deepLinking: true,
          presets: [
            (window as any).SwaggerUIBundle.presets.apis,
            (window as any).SwaggerUIStandalonePreset
          ],
          layout: "StandaloneLayout"
        });
      }
    }

    // Dynamically load Swagger UI bundle JS and CSS
    const linkId = 'swagger-ui-css';
    if (!document.getElementById(linkId)) {
      const link = document.createElement('link');
      link.id = linkId;
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui.css';
      document.head.appendChild(link);
    }

    const scriptId = 'swagger-ui-bundle-js';
    const presetId = 'swagger-ui-standalone-preset-js';
    if (!document.getElementById(scriptId)) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-bundle.js';
      script.onload = () => {
        if (!document.getElementById(presetId)) {
          const presetScript = document.createElement('script');
          presetScript.id = presetId;
          presetScript.src = 'https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-standalone-preset.js';
          presetScript.onload = () => initSwagger();
          document.head.appendChild(presetScript);
        } else {
          initSwagger();
        }
      };
      document.head.appendChild(script);
    } else {
      initSwagger();
    }
  }, []);

  const swaggerThemeCss = isDark ? `
    .swagger-ui { color: #f8fafc !important; }
    .swagger-ui .info .title { color: #38bdf8 !important; }
    .swagger-ui .info p, .swagger-ui .info li { color: #cbd5e1 !important; }
    .swagger-ui .scheme-container { background: #0f172a !important; border: 1px solid rgba(255,255,255,0.1) !important; box-shadow: none !important; }
    .swagger-ui .opblock { border-radius: 12px !important; }
    .swagger-ui .opblock .opblock-summary-method { border-radius: 8px !important; font-weight: 800 !important; }
    .swagger-ui select { background: #1e293b !important; color: #fff !important; border: 1px solid #334155 !important; }
    .swagger-ui label { color: #cbd5e1 !important; }
    .swagger-ui table thead tr th { color: #cbd5e1 !important; }
    .swagger-ui .opblock-description-wrapper p { color: #cbd5e1 !important; }
  ` : `
    .swagger-ui { color: #0f172a !important; }
    .swagger-ui .info .title { color: #0284c7 !important; }
    .swagger-ui .info p, .swagger-ui .info li { color: #334155 !important; }
    .swagger-ui .scheme-container { background: #f8fafc !important; border: 1px solid #cbd5e1 !important; box-shadow: none !important; }
    .swagger-ui .opblock { border-radius: 12px !important; box-shadow: 0 1px 3px rgba(0,0,0,0.05) !important; }
    .swagger-ui .opblock .opblock-summary-method { border-radius: 8px !important; font-weight: 800 !important; }
    .swagger-ui select { background: #ffffff !important; color: #0f172a !important; border: 1px solid #cbd5e1 !important; }
    .swagger-ui label { color: #1e293b !important; }
    .swagger-ui table thead tr th { color: #1e293b !important; }
    .swagger-ui .opblock-description-wrapper p { color: #334155 !important; }
  `;

  const methodBadgeClass = (method: PlatformEndpointDoc['method']) => {
    if (method === 'WS') return 'bg-purple-500/20 text-purple-600 dark:text-purple-400 border-purple-500/30';
    if (method === 'POST') return 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/30';
    return 'bg-blue-500/20 text-blue-600 dark:text-blue-400 border-blue-500/30';
  };

  return (
    <div className={`flex-1 border rounded-3xl p-4 sm:p-6 relative overflow-hidden flex flex-col transition-colors ${cardBgClass} min-h-0 overflow-y-auto custom-scrollbar`}>
      <style>{swaggerThemeCss}</style>
      <div className="flex justify-between items-center pb-4 border-b border-slate-500/20 mb-5 flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-bold text-emerald-600 dark:text-emerald-400">{t('docsTitle')}</h2>
          <p className="text-xs text-slate-700 dark:text-slate-300 font-medium mt-0.5">
            {t('docsSubtitle')}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <a
            href="/api/export.csv"
            download="brussels-bike-counters-live.csv"
            onClick={() => trackEvent('data_export', { export_format: 'csv_live', tab_name: 'docs' })}
            className="px-3 py-1.5 bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 font-bold text-xs rounded-xl hover:bg-emerald-500/30 transition-all"
          >
            {t('docsLiveCsvBtn')}
          </a>
          <a
            href="/api-docs/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('cta_click', { cta_id: 'docs_openapi_json', tab_name: 'docs' })}
            className="px-3 py-1.5 bg-blue-500/20 text-blue-700 dark:text-blue-400 border border-blue-500/30 font-bold text-xs rounded-xl hover:bg-blue-500/30 transition-all"
          >
            {t('docsOpenApiBtn')} &rarr;
          </a>
        </div>
      </div>

      {/* Wave 2 Platform Endpoints & Realtime Voice Protocol Quick-Reference */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 mb-6">
        {PLATFORM_ENDPOINT_HIGHLIGHTS.map((ep) => (
          <div
            key={`${ep.method}:${ep.path}`}
            className={`p-3.5 rounded-2xl border text-xs flex flex-col gap-1.5 ${
              isDark ? 'bg-white/5 border-white/10' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`px-2 py-0.5 rounded-md font-mono font-extrabold text-[10px] border shrink-0 ${methodBadgeClass(ep.method)}`}>
                  {ep.method}
                </span>
                <code className="font-mono font-bold truncate">{ep.path}</code>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
                {t(ep.badgeKey)}
              </span>
            </div>
            <p className={isDark ? 'text-slate-300' : 'text-slate-600'}>{t(ep.summaryKey)}</p>
          </div>
        ))}
      </div>

      <div id="swagger-ui-spa-container" className={`flex-1 rounded-2xl p-3 sm:p-4 border overflow-x-auto transition-colors ${isDark ? 'bg-slate-900 border-white/10 text-white' : 'bg-white border-slate-200 text-slate-900 shadow-sm'}`} />
    </div>
  );
}
