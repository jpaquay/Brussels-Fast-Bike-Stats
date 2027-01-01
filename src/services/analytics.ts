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
const ENCODED_EMAIL_PII_RE =
  /(?:[a-z0-9._+-]|%(?:25)*(?:2b|2d|2e|5f))+(?:@|%(?:25)*40)(?:(?:[a-z0-9-]|%(?:25)*2d)+(?:\.|%(?:25)*2e))+[a-z]{2,}/i;
const JWT_PII_RE = /(?:^|[^a-z0-9])eyj[a-z0-9_-]{8,}(?:\.|%(?:25)*2e)[a-z0-9_-]{8,}/i;
const TOKEN_PII_RE =
  /(?:^|[^a-z0-9])(?:AIza[0-9a-z_-]{35,}|ya29\.[0-9a-z._-]{10,}|GOCSPX-[0-9a-z_-]{20,}|gh[pousr]_[0-9a-z]{20,}|github_pat_[0-9a-z_]{20,}|glpat-[0-9a-z_-]{20,}|dop_v1_[0-9a-f]{32,}|pypi-[0-9a-z_-]{32,}|SG\.[0-9a-z_-]{16,}\.[0-9a-z_-]{16,}|(?:AKIA|ASIA)[0-9A-Z]{16}|(?:xox[baprsfe]|xapp)-[0-9a-z-]{10,}|npm_[0-9a-z]{30,}|hf_[0-9a-z]{30,}|sk-(?:proj-|ant-)?[0-9a-z_-]{20,}|(?:sk|rk)_(?:live|test)_[0-9a-z]{16,}|whsec_[0-9a-z]{20,}|shp(?:at|ca|pa|ss)_[0-9a-f]{32,}|re_[0-9a-z_]{20,}|(?:bearer|basic)(?:\s|\+|%(?:25)*20)+[a-z0-9._~+/=-]{8,})(?=$|[^a-z0-9_-])/i;
const IPV4_PII_RE = /(?<![0-9])(?:\d{1,3}\.){3}\d{1,3}(?![0-9])/;
const IPV6_PII_RE =
  /(?:^|[^a-z0-9:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5}|(?:[0-9a-f]{1,4}:){1,7}:|::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})(?=$|[^a-z0-9:])/i;
const IPV6_LABEL_PREFIX_RE = /(?<=^|[^a-z0-9])[0-9a-f]*[g-z_.-][a-z0-9_.-]*:(?!\/)/gi;
const INVISIBLE_CHARS_RE =
  /[\x00-\x1f\x7f-\x9f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g;

function hasOwnKey(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function safeGetOwn(
  obj: object,
  key: string,
): { ok: true; value: unknown } | { ok: false } {
  try {
    if (!hasOwnKey(obj, key)) return { ok: false };
    return { ok: true, value: (obj as Record<string, unknown>)[key] };
  } catch {
    return { ok: false };
  }
}

function matchesIpv6Pii(val: string): boolean {
  if (IPV6_PII_RE.test(val)) return true;
  if (val.includes(':')) {
    const stripped = val.replace(IPV6_LABEL_PREFIX_RE, ' ');
    if (stripped !== val && IPV6_PII_RE.test(stripped)) return true;
  }
  return false;
}

function matchesRawPiiPatterns(val: string): boolean {
  return (
    EMAIL_PII_RE.test(val) ||
    ENCODED_EMAIL_PII_RE.test(val) ||
    JWT_PII_RE.test(val) ||
    TOKEN_PII_RE.test(val) ||
    IPV4_PII_RE.test(val) ||
    matchesIpv6Pii(val)
  );
}

function matchesAnyPiiPattern(val: string): boolean {
  if (matchesRawPiiPatterns(val)) return true;
  const stripped = val.replace(INVISIBLE_CHARS_RE, '');
  return stripped !== val && matchesRawPiiPatterns(stripped);
}

function safeDecodePercentSequences(value: string): string {
  return value.replace(/(?:%[0-9a-f]{2})+/gi, (seq) => {
    try {
      return decodeURIComponent(seq);
    } catch {
      return seq.replace(/%[0-9a-f]{2}/gi, (byte) => {
        try {
          return decodeURIComponent(byte);
        } catch {
          return byte;
        }
      });
    }
  });
}

export function isLikelyPii(val: string): boolean {
  if (typeof val !== 'string' || !val) return false;
  if (matchesAnyPiiPattern(val)) return true;
  let current = val;
  for (let pass = 0; pass < 6; pass++) {
    const collapsed = current.replace(/(?:%25)+(?=[0-9a-f]{2})/gi, '%');
    let decoded: string;
    try {
      decoded = decodeURIComponent(collapsed);
    } catch {
      decoded = safeDecodePercentSequences(collapsed);
    }
    if (decoded === current) break;
    if (matchesAnyPiiPattern(decoded)) return true;
    current = decoded;
  }
  return false;
}

export function sanitizeAnalyticsValue(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'number' && !Number.isFinite(val)) return '';
  if (typeof val === 'object' || typeof val === 'function' || typeof val === 'symbol') return '';
  const stripped = String(val).replace(INVISIBLE_CHARS_RE, '');
  if (stripped.trim().length === 0) return '';
  return stripped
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

  let keys: string[];
  try {
    keys = Object.keys(rawParams);
  } catch {
    return clean;
  }

  const filterTypeEntry = safeGetOwn(rawParams, 'filter_type');
  const ownFilterType = filterTypeEntry.ok ? filterTypeEntry.value : undefined;
  const rawFilterType =
    typeof ownFilterType === 'string'
      ? ownFilterType.replace(INVISIBLE_CHARS_RE, '').trim().toLowerCase()
      : sanitizeAnalyticsValue(ownFilterType);
  const isSearchFilter =
    eventName === 'map_filter_change' && rawFilterType === 'search';

  for (const key of keys) {
    if (!ALLOWED_GA4_PARAM_SET.has(key)) continue;

    if (isSearchFilter && key === 'filter_type') {
      clean[key] = 'search';
      continue;
    }

    const entry = key === 'filter_type' ? filterTypeEntry : safeGetOwn(rawParams, key);
    if (!entry.ok) continue;

    if (isSearchFilter && key === 'filter_value') {
      const rawSearch = entry.value;
      const rawVal =
        rawSearch === undefined ||
        rawSearch === null ||
        (typeof rawSearch === 'number' && !Number.isFinite(rawSearch)) ||
        typeof rawSearch === 'object' ||
        typeof rawSearch === 'function' ||
        typeof rawSearch === 'symbol'
          ? ''
          : String(rawSearch).replace(INVISIBLE_CHARS_RE, '').trim().toLowerCase();
      clean[key] = rawVal === '' || rawVal === 'cleared' ? 'cleared' : 'active';
      continue;
    }

    const v = sanitizeSafeScalarForParam(entry.value);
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
  try {
    const sanitized = sanitizeAnalyticsParams(
      name,
      params as unknown as Record<string, unknown>,
    );
    if (typeof window !== 'undefined') {
      const ndTrack = (window as any).ndTrack;
      if (typeof ndTrack === 'function') {
        ndTrack.call(window, name, sanitized);
      }
    }
  } catch {
    // Analytics failures must never disrupt user interactions
  }
}

export function setAnalyticsContext(context: AnalyticsContext): void {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return;
  const clean: Record<string, string> = {};
  const uiLangEntry = safeGetOwn(context, 'ui_lang');
  if (uiLangEntry.ok && uiLangEntry.value) {
    const v = sanitizeSafeScalarForParam(uiLangEntry.value);
    if (v) clean.ui_lang = v;
  }
  const uiThemeEntry = safeGetOwn(context, 'ui_theme');
  if (uiThemeEntry.ok && uiThemeEntry.value) {
    const v = sanitizeSafeScalarForParam(uiThemeEntry.value);
    if (v) clean.ui_theme = v;
  }
  const tabNameEntry = safeGetOwn(context, 'tab_name');
  if (tabNameEntry.ok && tabNameEntry.value) {
    const v = sanitizeSafeScalarForParam(tabNameEntry.value);
    if (v) clean.tab_name = v;
  }
  if (Object.keys(clean).length === 0) return;
  try {
    if (typeof window !== 'undefined') {
      const ndSetContext = (window as any).ndSetContext;
      if (typeof ndSetContext === 'function') {
        ndSetContext.call(window, clean);
      }
    }
  } catch {
    // Analytics failures must never disrupt user interactions
  }
}
