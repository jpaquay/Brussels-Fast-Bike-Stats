import type { SupportedLang } from '../i18n/translations';

export type AnalyticsTheme = 'light' | 'dark';
export type AnalyticsTabName = 'dashboard' | 'analytics' | 'hotspots' | 'help' | 'docs';

export const ALLOWED_GA4_EVENTS = [
  'tab_switch',
  'language_change',
  'theme_change',
  'stream_toggle',
  'station_open',
  'station_history_range',
  'station_duel',
  'map_layer_change',
  'map_filter_change',
  'analytics_interact',
  'data_export',
  'weather_refresh',
  'ai_ask',
  'voice_session',
  'cta_click',
  'consent_choice',
] as const;

export type GA4EventName = (typeof ALLOWED_GA4_EVENTS)[number];

export const ALLOWED_GA4_PARAMS = [
  'ui_lang',
  'ui_theme',
  'tab_name',
  'previous_tab',
  'previous_lang',
  'stream_state',
  'station_id',
  'corridor_id',
  'source_surface',
  'date_range',
  'compare_station_id',
  'action',
  'map_layer',
  'filter_type',
  'filter_value',
  'export_format',
  'weather_source',
  'rideability_tier',
  'chat_mode',
  'prompt_type',
  'capture_mode',
  'cta_id',
  'consent_state',
] as const;

export type GA4ParamKey = (typeof ALLOWED_GA4_PARAMS)[number];

export const ALLOWED_GA4_EVENT_SET: ReadonlySet<string> = new Set(ALLOWED_GA4_EVENTS);
export const ALLOWED_GA4_PARAM_SET: ReadonlySet<string> = new Set(ALLOWED_GA4_PARAMS);

export interface AnalyticsEventParamsMap {
  tab_switch: {
    tab_name: AnalyticsTabName;
    previous_tab?: AnalyticsTabName;
    ui_lang?: SupportedLang;
    ui_theme?: AnalyticsTheme;
  };
  language_change: {
    ui_lang: SupportedLang;
    previous_lang?: SupportedLang;
    tab_name?: AnalyticsTabName;
  };
  theme_change: {
    ui_theme: AnalyticsTheme;
    tab_name?: AnalyticsTabName;
  };
  stream_toggle: {
    stream_state: 'on' | 'off';
    tab_name?: AnalyticsTabName;
  };
  station_open: {
    station_id: string;
    corridor_id?: string;
    source_surface?: string;
  };
  station_history_range: {
    station_id: string;
    date_range: string;
  };
  station_duel: {
    station_id: string;
    compare_station_id?: string;
    action: string;
  };
  map_layer_change: {
    map_layer: string;
    ui_theme?: AnalyticsTheme;
    ui_lang?: SupportedLang;
  };
  map_filter_change: {
    filter_type: 'corridor' | 'commune' | 'search' | 'metric' | 'compare_months' | 'reset';
    filter_value: string;
  };
  analytics_interact: {
    action: string;
    filter_value?: string;
  };
  data_export: {
    export_format: string;
    station_id?: string;
    tab_name?: AnalyticsTabName;
  };
  weather_refresh: {
    weather_source?: string;
    rideability_tier?: string;
    tab_name?: AnalyticsTabName;
  };
  ai_ask: {
    chat_mode: string;
    prompt_type: string;
    ui_lang?: SupportedLang;
  };
  voice_session: {
    action: string;
    capture_mode?: string;
    ui_lang?: SupportedLang;
  };
  cta_click: {
    cta_id: string;
    station_id?: string;
    tab_name?: AnalyticsTabName;
  };
  consent_choice: {
    consent_state: 'granted' | 'denied';
    ui_lang?: SupportedLang;
  };
}

export interface AnalyticsContext {
  ui_lang?: SupportedLang;
  ui_theme?: AnalyticsTheme;
  tab_name?: AnalyticsTabName | string;
}

const EMAIL_PII_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i;
const ENCODED_EMAIL_PII_RE = /[a-z0-9._+-]+%40[a-z0-9.-]+\.[a-z]{2,}/i;
const JWT_PII_RE = /\beyj[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}/i;
const IPV4_PII_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;

function hasOwnKey(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function isLikelyPii(val: string): boolean {
  if (typeof val !== 'string' || !val) return false;
  return (
    EMAIL_PII_RE.test(val) ||
    ENCODED_EMAIL_PII_RE.test(val) ||
    JWT_PII_RE.test(val) ||
    IPV4_PII_RE.test(val)
  );
}

export function sanitizeAnalyticsValue(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'number' && !Number.isFinite(val)) return '';
  if (typeof val === 'object' || typeof val === 'function' || typeof val === 'symbol') return '';
  return String(val)
    .toLowerCase()
    .replace(/[^a-z0-9_./:-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 64);
}

function sanitizeSafeScalarForParam(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'number' && !Number.isFinite(val)) return '';
  if (typeof val === 'object' || typeof val === 'function' || typeof val === 'symbol') return '';
  if (typeof val === 'string' && isLikelyPii(val)) return '';
  return sanitizeAnalyticsValue(val);
}

export function sanitizeAnalyticsParams(
  eventName: GA4EventName,
  rawParams?: Record<string, unknown>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  if (!ALLOWED_GA4_EVENT_SET.has(eventName)) return clean;
  if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) return clean;

  const ownFilterType = hasOwnKey(rawParams, 'filter_type')
    ? rawParams.filter_type
    : undefined;
  const rawFilterType =
    typeof ownFilterType === 'string'
      ? ownFilterType.trim().toLowerCase()
      : sanitizeAnalyticsValue(ownFilterType);
  const isSearchFilter =
    eventName === 'map_filter_change' && rawFilterType === 'search';

  for (const key of Object.keys(rawParams)) {
    if (!ALLOWED_GA4_PARAM_SET.has(key)) continue;

    if (isSearchFilter && key === 'filter_type') {
      clean[key] = 'search';
      continue;
    }

    if (isSearchFilter && key === 'filter_value') {
      const rawSearch = rawParams[key];
      const rawVal =
        rawSearch === undefined ||
        rawSearch === null ||
        (typeof rawSearch === 'number' && !Number.isFinite(rawSearch)) ||
        typeof rawSearch === 'object' ||
        typeof rawSearch === 'function' ||
        typeof rawSearch === 'symbol'
          ? ''
          : String(rawSearch).trim().toLowerCase();
      clean[key] = rawVal === '' || rawVal === 'cleared' ? 'cleared' : 'active';
      continue;
    }

    const v = sanitizeSafeScalarForParam(rawParams[key]);
    if (v) {
      clean[key] = v;
    }
  }

  return clean;
}

export function trackEvent<E extends GA4EventName>(
  name: E,
  params: AnalyticsEventParamsMap[E],
): void {
  if (!ALLOWED_GA4_EVENT_SET.has(name)) return;
  const sanitized = sanitizeAnalyticsParams(
    name,
    params as unknown as Record<string, unknown>,
  );
  try {
    if (typeof window !== 'undefined' && typeof (window as any).ndTrack === 'function') {
      (window as any).ndTrack(name, sanitized);
    }
  } catch {
    // Analytics failures must never disrupt user interactions
  }
}

export function setAnalyticsContext(context: AnalyticsContext): void {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return;
  const clean: Record<string, string> = {};
  if (hasOwnKey(context, 'ui_lang') && context.ui_lang) {
    const v = sanitizeSafeScalarForParam(context.ui_lang);
    if (v) clean.ui_lang = v;
  }
  if (hasOwnKey(context, 'ui_theme') && context.ui_theme) {
    const v = sanitizeSafeScalarForParam(context.ui_theme);
    if (v) clean.ui_theme = v;
  }
  if (hasOwnKey(context, 'tab_name') && context.tab_name) {
    const v = sanitizeSafeScalarForParam(context.tab_name);
    if (v) clean.tab_name = v;
  }
  if (Object.keys(clean).length === 0) return;
  try {
    if (typeof window !== 'undefined' && typeof (window as any).ndSetContext === 'function') {
      (window as any).ndSetContext(clean);
    }
  } catch {
    // Analytics failures must never disrupt user interactions
  }
}
