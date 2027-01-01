import React, { useEffect, useRef, useState } from 'react';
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

const SWAGGER_LOAD_ERROR_FALLBACK = {
  en: 'Interactive API explorer failed to load. You can still download the OpenAPI specification directly.',
  fr: 'L’explorateur d’API interactif n’a pas pu être chargé. Vous pouvez toujours télécharger la spécification OpenAPI.',
  nl: 'De interactieve API-verkenner kon niet worden geladen. U kunt de OpenAPI-specificatie nog steeds rechtstreeks downloaden.',
} as const;

const NEW_TAB_HINT_LABELS = {
  en: 'Opens in a new tab',
  fr: 'Ouvre dans un nouvel onglet',
  nl: 'Opent in een nieuw tabblad',
} as const;

export function toSafeDocsHref(rawHref: unknown): string {
  if (typeof rawHref !== 'string') return '#';
  const trimmed = rawHref.trim();
  if (!trimmed || /[\u0000-\u001F\u007F-\u009F]/.test(trimmed)) return '#';
  if (trimmed.includes('\\')) return '#';
  if (trimmed.startsWith('#')) return trimmed;
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? '#' : trimmed;
  }
  if (!/^(https?:\/\/|mailto:)/i.test(trimmed)) return '#';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'mailto:') {
      return parsed.pathname.trim().length > 0 ? trimmed : '#';
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '#';
    if (parsed.username || parsed.password || /^https?:\/\/[^/?#]*@/i.test(trimmed)) return '#';
    return trimmed;
  } catch {
    return '#';
  }
}

export function patchSwaggerAccessibility(container: HTMLElement | null, selectLabel: string): void {
  if (!container) return;

  const resolvedLabel =
    typeof selectLabel === 'string' && selectLabel.trim().length > 0
      ? selectLabel.trim()
      : 'Select API server';

  // Ensure every Swagger <select> (Servers selector) has a non-empty accessible name
  container.querySelectorAll<HTMLSelectElement>('select').forEach((sel) => {
    const ariaLabel = sel.getAttribute('aria-label');
    const ariaLabelledBy = sel.getAttribute('aria-labelledby');
    const hasLabel =
      (typeof ariaLabel === 'string' && ariaLabel.trim().length > 0) ||
      (typeof ariaLabelledBy === 'string' && ariaLabelledBy.trim().length > 0);
    if (!hasLabel) {
      sel.setAttribute('aria-label', resolvedLabel);
    }
  });

  // Eliminate nested-interactive violation: Swagger renders <a class="nostyle"> inside <button class="opblock-summary-control">
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    container.querySelectorAll<HTMLAnchorElement>('button.opblock-summary-control a.nostyle').forEach((anchor) => {
      if (!anchor.parentNode) return;
      const replacement = document.createElement('span');
      replacement.className = anchor.className;
      const title = typeof anchor.getAttribute === 'function' ? anchor.getAttribute('title') : null;
      if (typeof title === 'string' && title.trim().length > 0 && typeof replacement.setAttribute === 'function') {
        replacement.setAttribute('title', title);
      }
      while (anchor.firstChild) {
        replacement.appendChild(anchor.firstChild);
      }
      if (typeof anchor.replaceWith === 'function') {
        anchor.replaceWith(replacement);
      } else {
        anchor.parentNode.replaceChild(replacement, anchor);
      }
    });
  }

  // Ensure decorative SVGs inside Swagger buttons are hidden from screen readers
  container.querySelectorAll<SVGElement>('button svg').forEach((svg) => {
    const ariaLabel = svg.getAttribute('aria-label');
    const ariaLabelledBy = svg.getAttribute('aria-labelledby');
    const ariaHidden = svg.getAttribute('aria-hidden');
    const hasName =
      (typeof ariaLabel === 'string' && ariaLabel.trim().length > 0) ||
      (typeof ariaLabelledBy === 'string' && ariaLabelledBy.trim().length > 0);
    const hasHidden = typeof ariaHidden === 'string' && ariaHidden.trim().length > 0;
    if (!hasName && !hasHidden) {
      svg.setAttribute('aria-hidden', 'true');
    }
  });

  // Neutralize unsafe link/area/form action schemes inside Swagger-rendered HTML (javascript:, data:, vbscript:, etc.)
  // Query a[href] and area[href] separately for mock-DOM compatibility.
  const neutralizeHrefEl = (el: HTMLAnchorElement | HTMLAreaElement) => {
    const rawHref = el.getAttribute('href');
    const safeHref = toSafeDocsHref(rawHref);
    if (rawHref !== null && safeHref === '#' && rawHref.trim() !== '#') {
      el.setAttribute('href', '#');
      el.removeAttribute('target');
      el.removeAttribute('rel');
    }
  };
  container.querySelectorAll<HTMLAnchorElement>('a[href]').forEach(neutralizeHrefEl);
  container.querySelectorAll<HTMLAreaElement>('area[href]').forEach(neutralizeHrefEl);
  container.querySelectorAll<HTMLFormElement>('form[action]').forEach((form) => {
    const rawAction = form.getAttribute('action');
    const safeAction = toSafeDocsHref(rawAction);
    if (rawAction !== null && safeAction === '#' && rawAction.trim() !== '#') {
      form.setAttribute('action', '#');
    }
  });
  const neutralizeFormActionEl = (el: HTMLButtonElement | HTMLInputElement) => {
    const rawAction = el.getAttribute('formaction');
    const safeAction = toSafeDocsHref(rawAction);
    if (rawAction !== null && safeAction === '#' && rawAction.trim() !== '#') {
      el.setAttribute('formaction', '#');
    }
  };
  container.querySelectorAll<HTMLButtonElement>('button[formaction]').forEach(neutralizeFormActionEl);
  container.querySelectorAll<HTMLInputElement>('input[formaction]').forEach(neutralizeFormActionEl);

  // Ensure external Swagger links opening in a new tab include noopener noreferrer
  // Check both exact selector (mock-DOM compatibility) and case-insensitive target attribute.
  const blankTargets = new Set<HTMLAnchorElement | HTMLAreaElement>();
  container.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]').forEach((a) => blankTargets.add(a));
  container.querySelectorAll<HTMLAnchorElement>('a[target]').forEach((a) => {
    const tAttr = a.getAttribute('target');
    if (typeof tAttr === 'string' && tAttr.trim().toLowerCase() === '_blank') {
      blankTargets.add(a);
    }
  });
  container.querySelectorAll<HTMLAreaElement>('area[target]').forEach((area) => {
    const tAttr = area.getAttribute('target');
    if (typeof tAttr === 'string' && tAttr.trim().toLowerCase() === '_blank') {
      blankTargets.add(area);
    }
  });
  blankTargets.forEach((anchor) => {
    const rawRel = anchor.getAttribute('rel');
    const tokens = (typeof rawRel === 'string' ? rawRel : '')
      .split(/\s+/)
      .map((tok) => tok.trim().toLowerCase())
      .filter((tok) => Boolean(tok) && tok !== 'opener');
    if (!tokens.includes('noopener')) tokens.push('noopener');
    if (!tokens.includes('noreferrer')) tokens.push('noreferrer');
    const nextRel = tokens.join(' ');
    if (nextRel !== rawRel) {
      anchor.setAttribute('rel', nextRel);
    }
  });
}

type SwaggerLoadState = 'idle' | 'loading' | 'ready' | 'error';

export function DocsTab({ isDark, cardBgClass }: { isDark: boolean; cardBgClass: string }) {
  const { t, lang } = useI18n();
  const safeCardBgClass = typeof cardBgClass === 'string' ? cardBgClass : '';
  const rawSelectLabel = t('docsServerSelectAria');
  const selectLabel =
    typeof rawSelectLabel === 'string' && rawSelectLabel.trim().length > 0
      ? rawSelectLabel.trim()
      : 'Select API server';
  const swaggerContainerRef = useRef<HTMLDivElement | null>(null);
  const selectLabelRef = useRef<string>(selectLabel);
  selectLabelRef.current = selectLabel;
  const [swaggerState, setSwaggerState] = useState<SwaggerLoadState>('idle');

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }

    let cancelled = false;
    let observer: MutationObserver | null = null;
    const cleanupListeners: Array<() => void> = [];

    const LOAD_STATE_ATTR = 'data-swagger-load-state';

    function getScriptLoadState(el: HTMLElement): string | null {
      return typeof el.getAttribute === 'function' ? el.getAttribute(LOAD_STATE_ATTR) : null;
    }

    function setScriptLoadState(el: HTMLElement, state: 'loading' | 'loaded' | 'error'): void {
      if (typeof el.setAttribute === 'function') {
        el.setAttribute(LOAD_STATE_ATTR, state);
      }
    }

    function attachScriptLifecycleGuards(el: HTMLScriptElement): void {
      setScriptLoadState(el, 'loading');
      if (typeof el.addEventListener === 'function') {
        el.addEventListener(
          'load',
          () => {
            setScriptLoadState(el, 'loaded');
          },
          { once: true },
        );
        el.addEventListener(
          'error',
          () => {
            setScriptLoadState(el, 'error');
            el.remove?.();
          },
          { once: true },
        );
      }
    }

    function trackElementListener(
      el: HTMLElement,
      event: 'load' | 'error',
      handler: () => void,
    ): void {
      if (typeof el.addEventListener === 'function' && typeof el.removeEventListener === 'function') {
        el.addEventListener(event, handler);
        cleanupListeners.push(() => el.removeEventListener(event, handler));
      }
    }

    function markError() {
      if (!cancelled) {
        setSwaggerState('error');
      }
    }

    function initSwagger(failIfMissing = false) {
      if (cancelled) return;
      const win = window as unknown as {
        SwaggerUIBundle?: {
          (config: Record<string, unknown>): unknown;
          presets?: { apis?: unknown };
        };
        SwaggerUIStandalonePreset?: unknown;
      };
      const bundle = win.SwaggerUIBundle;
      const standalonePreset = win.SwaggerUIStandalonePreset;
      const apisPreset = bundle?.presets?.apis;

      if (typeof bundle !== 'function' || !apisPreset || !standalonePreset || !openApiSpec) {
        if (failIfMissing) {
          markError();
        }
        return;
      }

      try {
        bundle({
          spec: openApiSpec,
          dom_id: '#swagger-ui-spa-container',
          deepLinking: true,
          validatorUrl: null,
          presets: [apisPreset, standalonePreset],
          layout: 'StandaloneLayout',
          onComplete: () => {
            if (cancelled) return;
            patchSwaggerAccessibility(swaggerContainerRef.current, selectLabelRef.current);
            setSwaggerState('ready');
          },
        });
      } catch {
        markError();
      }
    }

    function ensurePresetThenInit() {
      if (cancelled) return;
      const win = window as unknown as { SwaggerUIStandalonePreset?: unknown };
      if (win.SwaggerUIStandalonePreset) {
        initSwagger(true);
        return;
      }
      const presetId = 'swagger-ui-standalone-preset-js';
      let existingPreset = document.getElementById(presetId) as HTMLScriptElement | null;
      if (existingPreset && getScriptLoadState(existingPreset) === 'error') {
        existingPreset.remove?.();
        existingPreset = null;
      }
      if (!existingPreset) {
        const presetScript = document.createElement('script');
        presetScript.id = presetId;
        presetScript.src = '/vendor/swagger-ui/swagger-ui-standalone-preset.js';
        attachScriptLifecycleGuards(presetScript);
        presetScript.onload = () => {
          setScriptLoadState(presetScript, 'loaded');
          initSwagger(true);
        };
        presetScript.onerror = () => {
          setScriptLoadState(presetScript, 'error');
          presetScript.remove?.();
          markError();
        };
        cleanupListeners.push(() => {
          presetScript.onload = null;
          presetScript.onerror = null;
        });
        document.head.appendChild(presetScript);
      } else if (getScriptLoadState(existingPreset) === 'loaded') {
        initSwagger(true);
      } else {
        trackElementListener(existingPreset, 'load', () => initSwagger(true));
        trackElementListener(existingPreset, 'error', () => {
          setScriptLoadState(existingPreset, 'error');
          existingPreset.remove?.();
          markError();
        });
        initSwagger(false);
      }
    }

    if (swaggerContainerRef.current && typeof MutationObserver !== 'undefined') {
      let isPatching = false;
      observer = new MutationObserver(() => {
        if (cancelled || isPatching) return;
        isPatching = true;
        try {
          patchSwaggerAccessibility(swaggerContainerRef.current, selectLabelRef.current);
        } finally {
          observer?.takeRecords?.();
          isPatching = false;
        }
      });
      observer.observe(swaggerContainerRef.current, { childList: true, subtree: true });
    }

    setSwaggerState('loading');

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
    let existingBundle = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (existingBundle && getScriptLoadState(existingBundle) === 'error') {
      existingBundle.remove?.();
      existingBundle = null;
    }
    if (!existingBundle) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.src = '/vendor/swagger-ui/swagger-ui-bundle.js';
      attachScriptLifecycleGuards(script);
      script.onload = () => {
        setScriptLoadState(script, 'loaded');
        ensurePresetThenInit();
      };
      script.onerror = () => {
        setScriptLoadState(script, 'error');
        script.remove?.();
        markError();
      };
      cleanupListeners.push(() => {
        script.onload = null;
        script.onerror = null;
      });
      document.head.appendChild(script);
    } else {
      const win = window as unknown as {
        SwaggerUIBundle?: unknown;
        SwaggerUIStandalonePreset?: unknown;
      };
      if (win.SwaggerUIBundle && win.SwaggerUIStandalonePreset) {
        initSwagger(true);
      } else if (win.SwaggerUIBundle) {
        ensurePresetThenInit();
      } else if (getScriptLoadState(existingBundle) === 'loaded') {
        markError();
      } else {
        trackElementListener(existingBundle, 'load', () => ensurePresetThenInit());
        trackElementListener(existingBundle, 'error', () => {
          setScriptLoadState(existingBundle, 'error');
          existingBundle.remove?.();
          markError();
        });
        initSwagger(false);
      }
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      for (const remove of cleanupListeners) {
        remove();
      }
    };
  }, []);

  useEffect(() => {
    patchSwaggerAccessibility(swaggerContainerRef.current, selectLabel);
  }, [selectLabel]);

  const methodBadgeClass = (method: PlatformEndpointDoc['method']) => {
    if (method === 'WS') {
      return 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-500/20 dark:text-purple-300 dark:border-purple-500/30';
    }
    if (method === 'POST') {
      return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30';
    }
    return 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/30';
  };

  const errorBannerText = Object.prototype.hasOwnProperty.call(SWAGGER_LOAD_ERROR_FALLBACK, lang)
    ? SWAGGER_LOAD_ERROR_FALLBACK[lang as keyof typeof SWAGGER_LOAD_ERROR_FALLBACK]
    : SWAGGER_LOAD_ERROR_FALLBACK.en;
  const newTabHint = Object.prototype.hasOwnProperty.call(NEW_TAB_HINT_LABELS, lang)
    ? NEW_TAB_HINT_LABELS[lang as keyof typeof NEW_TAB_HINT_LABELS]
    : NEW_TAB_HINT_LABELS.en;
  const newTabHintId = 'docs-new-tab-hint';

  return (
    <section
      aria-label={t('docsTitle')}
      className={`flex-1 border rounded-3xl p-4 sm:p-6 relative overflow-hidden flex flex-col transition-colors ${safeCardBgClass} ${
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
          <span id={newTabHintId} className="sr-only">
            {newTabHint}
          </span>
          <a
            href="/api/export.csv"
            download="brussels-bike-counters-live.csv"
            onClick={() => trackEvent('data_export', { export_format: 'csv_live', tab_name: 'docs' })}
            className="px-3 py-1.5 min-h-[32px] inline-flex items-center bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30 font-bold text-xs rounded-xl hover:bg-emerald-200 dark:hover:bg-emerald-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:focus-visible:ring-emerald-400 transition-all"
          >
            {t('docsLiveCsvBtn')}
          </a>
          <a
            href="/api-docs/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            aria-describedby={newTabHintId}
            onClick={() => trackEvent('cta_click', { cta_id: 'docs_openapi_json', tab_name: 'docs' })}
            className="px-3 py-1.5 min-h-[32px] inline-flex items-center bg-blue-100 text-blue-800 border border-blue-300 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/30 font-bold text-xs rounded-xl hover:bg-blue-200 dark:hover:bg-blue-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:focus-visible:ring-blue-400 transition-all"
          >
            {t('docsOpenApiBtn')} &rarr;
          </a>
        </div>
      </div>

      {/* Wave 2 Platform Endpoints & Realtime Voice Protocol Quick-Reference */}
      <div
        role="region"
        aria-label={t('docsSubtitle')}
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 mb-6"
      >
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

      {swaggerState === 'error' && (
        <div
          role="alert"
          aria-live="assertive"
          className={`mb-4 p-4 rounded-2xl border text-xs font-medium flex items-center justify-between gap-3 flex-wrap ${
            isDark
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{errorBannerText}</span>
          <a
            href="/api-docs/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            aria-describedby={newTabHintId}
            className="px-3 py-1.5 min-h-[32px] inline-flex items-center rounded-xl border font-bold bg-white dark:bg-black/30 border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
          >
            {t('docsOpenApiBtn')}
          </a>
        </div>
      )}

      <div
        ref={swaggerContainerRef}
        id="swagger-ui-spa-container"
        aria-busy={swaggerState === 'loading' ? true : undefined}
        className={`flex-1 rounded-2xl p-3 sm:p-4 border overflow-x-auto transition-colors ${
          isDark ? 'bg-slate-900 border-white/10 text-white' : 'bg-white border-slate-200 text-slate-900 shadow-sm'
        }`}
      />
    </section>
  );
}
