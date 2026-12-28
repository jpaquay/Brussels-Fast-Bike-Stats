import React, { useEffect, useRef } from 'react';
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

function patchSwaggerAccessibility(container: HTMLElement | null, selectLabel: string): void {
  if (!container) return;

  // Ensure every Swagger <select> (Servers selector) has an accessible name
  container.querySelectorAll<HTMLSelectElement>('select').forEach((sel) => {
    if (!sel.getAttribute('aria-label') && !sel.getAttribute('aria-labelledby')) {
      sel.setAttribute('aria-label', selectLabel);
    }
  });

  // Eliminate nested-interactive violation: Swagger renders <a class="nostyle"> inside <button class="opblock-summary-control">
  container.querySelectorAll<HTMLAnchorElement>('button.opblock-summary-control a.nostyle').forEach((anchor) => {
    const replacement = document.createElement('span');
    replacement.className = anchor.className;
    while (anchor.firstChild) {
      replacement.appendChild(anchor.firstChild);
    }
    anchor.replaceWith(replacement);
  });

  // Ensure decorative SVGs inside Swagger buttons are hidden from screen readers
  container.querySelectorAll<SVGElement>('button svg').forEach((svg) => {
    if (!svg.getAttribute('aria-label') && !svg.getAttribute('aria-hidden')) {
      svg.setAttribute('aria-hidden', 'true');
    }
  });
}

export function DocsTab({ isDark, cardBgClass }: { isDark: boolean; cardBgClass: string }) {
  const { t } = useI18n();
  const swaggerContainerRef = useRef<HTMLDivElement | null>(null);
  const selectLabelRef = useRef<string>(t('docsServerSelectAria'));
  selectLabelRef.current = t('docsServerSelectAria');

  useEffect(() => {
    let observer: MutationObserver | null = null;

    function initSwagger() {
      if ((window as any).SwaggerUIBundle && (window as any).SwaggerUIStandalonePreset) {
        (window as any).SwaggerUIBundle({
          spec: openApiSpec,
          dom_id: '#swagger-ui-spa-container',
          deepLinking: true,
          validatorUrl: null,
          presets: [
            (window as any).SwaggerUIBundle.presets.apis,
            (window as any).SwaggerUIStandalonePreset,
          ],
          layout: 'StandaloneLayout',
          onComplete: () => {
            patchSwaggerAccessibility(swaggerContainerRef.current, selectLabelRef.current);
          },
        });
      }
    }

    if (swaggerContainerRef.current && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        patchSwaggerAccessibility(swaggerContainerRef.current, selectLabelRef.current);
      });
      observer.observe(swaggerContainerRef.current, { childList: true, subtree: true });
    }

    // Dynamically load vendored local Swagger UI bundle JS and CSS (zero external CDN dependencies)
    const linkId = 'swagger-ui-css';
    if (!document.getElementById(linkId)) {
      const link = document.createElement('link');
      link.id = linkId;
      link.rel = 'stylesheet';
      link.href = '/vendor/swagger-ui/swagger-ui.css';
      document.head.appendChild(link);
    }

    const scriptId = 'swagger-ui-bundle-js';
    const presetId = 'swagger-ui-standalone-preset-js';
    if (!document.getElementById(scriptId)) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.src = '/vendor/swagger-ui/swagger-ui-bundle.js';
      script.onload = () => {
        if (!document.getElementById(presetId)) {
          const presetScript = document.createElement('script');
          presetScript.id = presetId;
          presetScript.src = '/vendor/swagger-ui/swagger-ui-standalone-preset.js';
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

    return () => {
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    patchSwaggerAccessibility(swaggerContainerRef.current, t('docsServerSelectAria'));
  }, [t]);

  const methodBadgeClass = (method: PlatformEndpointDoc['method']) => {
    if (method === 'WS') {
      return 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-500/20 dark:text-purple-300 dark:border-purple-500/30';
    }
    if (method === 'POST') {
      return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30';
    }
    return 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/30';
  };

  return (
    <div
      className={`flex-1 border rounded-3xl p-4 sm:p-6 relative overflow-hidden flex flex-col transition-colors ${cardBgClass} ${
        isDark ? 'swagger-theme-dark' : 'swagger-theme-light'
      } min-h-0 overflow-y-auto custom-scrollbar`}
    >
      <div className="flex justify-between items-center pb-4 border-b border-slate-500/20 mb-5 flex-wrap gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-emerald-700 dark:text-emerald-400">
            {t('docsTitle')}
          </h1>
          <p className="text-xs text-slate-700 dark:text-slate-300 font-medium mt-0.5">
            {t('docsSubtitle')}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <a
            href="/api/export.csv"
            download="brussels-bike-counters-live.csv"
            onClick={() => trackEvent('data_export', { export_format: 'csv_live', tab_name: 'docs' })}
            className="px-3 py-1.5 min-h-[32px] inline-flex items-center bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30 font-bold text-xs rounded-xl hover:bg-emerald-200 dark:hover:bg-emerald-500/30 transition-all"
          >
            {t('docsLiveCsvBtn')}
          </a>
          <a
            href="/api-docs/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('cta_click', { cta_id: 'docs_openapi_json', tab_name: 'docs' })}
            className="px-3 py-1.5 min-h-[32px] inline-flex items-center bg-blue-100 text-blue-800 border border-blue-300 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/30 font-bold text-xs rounded-xl hover:bg-blue-200 dark:hover:bg-blue-500/30 transition-all"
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
                <span
                  className={`px-2 py-0.5 rounded-md font-mono font-extrabold text-[10px] border shrink-0 ${methodBadgeClass(
                    ep.method,
                  )}`}
                >
                  {ep.method}
                </span>
                <code className="font-mono font-bold truncate">{ep.path}</code>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 shrink-0">
                {t(ep.badgeKey)}
              </span>
            </div>
            <p className={isDark ? 'text-slate-300' : 'text-slate-700'}>{t(ep.summaryKey)}</p>
          </div>
        ))}
      </div>

      <div
        ref={swaggerContainerRef}
        id="swagger-ui-spa-container"
        className={`flex-1 rounded-2xl p-3 sm:p-4 border overflow-x-auto transition-colors ${
          isDark ? 'bg-slate-900 border-white/10 text-white' : 'bg-white border-slate-200 text-slate-900 shadow-sm'
        }`}
      />
    </div>
  );
}
