import React, { Suspense, lazy, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Sparkles,
  Sun,
  Moon,
  MapPin,
  Info,
  ExternalLink,
  X,
  Award,
  Gauge,
  BookOpen,
  Share2,
  AlertTriangle,
  RefreshCw,
  ArrowLeftRight,
} from 'lucide-react';
import { RideabilityCard } from './components/RideabilityCard';
import { EcoImpactTicker } from './components/EcoImpactTicker';
import { ErrorBoundary } from './components/ErrorBoundary';
import { COUNTER_PHOTOS } from './data/counterPhotos';
import { getStationById, SHORT_STATION_LABELS, STATIONS, VALID_COUNTERS } from './data/stations';
import { computeCorridorIntelligence } from './services/corridorIntelligence';
import type { BrusselsWeatherReport } from './services/weatherEngine';
import { useI18n } from './i18n/useI18n';
import { LANG_LABELS, SUPPORTED_LANGS, type SupportedLang } from './i18n/translations';
import { setAnalyticsContext, trackEvent } from './services/analytics';
import { fetchWithRetry, isAbortError } from './services/fetchWithRetry';
import { useFocusTrap } from './hooks/useFocusTrap';
import {
  TAB_SHORTCUT_KEYS,
  useAppKeyboardShortcuts,
  type AppShortcutAction,
} from './hooks/useKeyboardShortcuts';

const STATION_META_BY_ID = new Map(STATIONS.map((s) => [s.id, s]));

const MapTab = lazy(() => import('./components/MapTab').then((m) => ({ default: m.MapTab })));
const AnalyticsTab = lazy(() =>
  import('./components/AnalyticsTab').then((m) => ({ default: m.AnalyticsTab })),
);
const HelpTab = lazy(() => import('./components/HelpTab').then((m) => ({ default: m.HelpTab })));
const DocsTab = lazy(() => import('./components/DocsTab').then((m) => ({ default: m.DocsTab })));
const CounterDetails = lazy(() =>
  import('./components/CounterDetails').then((m) => ({ default: m.CounterDetails })),
);
const ShareSnapshotModal = lazy(() =>
  import('./components/ShareSnapshotModal').then((m) => ({ default: m.ShareSnapshotModal })),
);
const GracqChatDrawer = lazy(() =>
  import('./components/GracqChatDrawer').then((m) => ({ default: m.GracqChatDrawer })),
);

export const FB_SWR_TTL_MS = 6 * 60 * 60 * 1000;
export const FB_SWR_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
export const FB_SWR_WEATHER_KEY = 'fb_swr_weather_v1';
export const FB_SWR_BIKES_KEY = 'fb_swr_bikes_v1';

const FB_SWR_KNOWN_KEYS = [FB_SWR_WEATHER_KEY, FB_SWR_BIKES_KEY] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function getOwnBikeEntry(bikeData: unknown, id: string): Record<string, unknown> | null {
  if (!isPlainObject(bikeData) || !id) return null;
  if (!Object.prototype.hasOwnProperty.call(bikeData, id)) return null;
  const entry = bikeData[id];
  return isPlainObject(entry) ? entry : null;
}

function safeRemoveStorageKey(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage removal errors in restricted/private environments
  }
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  try {
    const e = err as { name?: unknown; code?: unknown };
    return (
      e.name === 'QuotaExceededError' ||
      e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      e.code === 22 ||
      e.code === 1014
    );
  } catch {
    return false;
  }
}

function cancelResponseBody(response: unknown): void {
  if (!response || typeof response !== 'object') return;
  try {
    const body = (response as { body?: { cancel?: () => unknown } }).body;
    if (body && typeof body.cancel === 'function') {
      const result = body.cancel();
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        (result as Promise<unknown>).catch(() => {});
      }
    }
  } catch {
    // Best-effort stream cleanup
  }
}

function evictSwrCacheForQuota(targetKey: string): void {
  const keysToEvict = new Set<string>(FB_SWR_KNOWN_KEYS);
  keysToEvict.add(targetKey);
  try {
    const storage = window.localStorage;
    if (typeof storage.length === 'number' && typeof storage.key === 'function') {
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith('fb_swr_')) {
          keysToEvict.add(k);
        }
      }
    }
  } catch {
    // Ignore enumeration errors
  }
  for (const k of keysToEvict) {
    safeRemoveStorageKey(k);
  }
}

export function isValidWeatherCachePayload(payload: unknown): payload is BrusselsWeatherReport {
  if (!isPlainObject(payload)) return false;
  if (
    typeof payload.temperature !== 'number' ||
    !Number.isFinite(payload.temperature) ||
    typeof payload.rideabilityScore !== 'number' ||
    !Number.isFinite(payload.rideabilityScore)
  ) {
    return false;
  }
  if (payload.hourly !== undefined && !Array.isArray(payload.hourly)) return false;
  if (payload.gearTips !== undefined && !Array.isArray(payload.gearTips)) return false;
  if (payload.condition !== undefined && typeof payload.condition !== 'string') return false;
  if (
    payload.windSpeed !== undefined &&
    (typeof payload.windSpeed !== 'number' || !Number.isFinite(payload.windSpeed))
  ) {
    return false;
  }
  return true;
}

export function isValidBikesCachePayload(
  payload: unknown,
): payload is { data: any; observedAt: string | null } {
  if (!isPlainObject(payload)) return false;
  if (!isPlainObject(payload.data)) return false;
  try {
    if (Object.keys(payload.data).length === 0) return false;
  } catch {
    return false;
  }
  if (
    payload.observedAt !== undefined &&
    payload.observedAt !== null &&
    typeof payload.observedAt !== 'string'
  ) {
    return false;
  }
  return true;
}

export function readSwrCache<T>(
  key: string,
  validator?: (payload: unknown) => payload is T,
): T | null {
  if (typeof window === 'undefined' || typeof key !== 'string' || key.trim().length === 0) {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    const now = Date.now();
    if (
      isPlainObject(parsed) &&
      typeof parsed.savedAt === 'number' &&
      Number.isFinite(parsed.savedAt) &&
      parsed.savedAt > 0 &&
      parsed.savedAt <= now + FB_SWR_MAX_FUTURE_SKEW_MS &&
      now - parsed.savedAt <= FB_SWR_TTL_MS &&
      isPlainObject(parsed.payload) &&
      (!validator || validator(parsed.payload))
    ) {
      return parsed.payload as T;
    }
    // Purge malformed, expired, future-skewed, or schema-invalid entries
    safeRemoveStorageKey(key);
  } catch {
    // Malformed JSON or inaccessible storage: best-effort purge to avoid poison loops
    safeRemoveStorageKey(key);
  }
  return null;
}

export function writeSwrCache<T>(key: string, payload: T): boolean {
  if (
    typeof window === 'undefined' ||
    typeof key !== 'string' ||
    key.trim().length === 0 ||
    !isPlainObject(payload)
  ) {
    return false;
  }
  let serialized: string;
  try {
    serialized = JSON.stringify({ savedAt: Date.now(), payload });
  } catch {
    return false;
  }
  try {
    window.localStorage.setItem(key, serialized);
    return true;
  } catch (err) {
    if (isQuotaExceededError(err)) {
      evictSwrCacheForQuota(key);
      try {
        window.localStorage.setItem(key, serialized);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

function TabSkeleton({ isDark }: { isDark: boolean }) {
  const blockClass = isDark ? 'bg-white/10' : 'bg-slate-200';
  return (
    <div
      role="status"
      aria-label="Loading"
      className={`rounded-3xl border p-6 space-y-4 animate-pulse ${
        isDark ? 'bg-white/[0.03] border-white/10' : 'bg-white border-slate-200 shadow-sm'
      }`}
    >
      <div className={`h-6 w-48 rounded-xl ${blockClass}`} />
      <div className={`h-4 w-72 rounded-lg ${blockClass}`} />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
        <div className={`h-32 rounded-2xl ${blockClass}`} />
        <div className={`h-32 rounded-2xl ${blockClass}`} />
        <div className={`h-32 rounded-2xl ${blockClass}`} />
      </div>
      <div className={`h-64 rounded-2xl ${blockClass}`} />
    </div>
  );
}

type ActiveTab = 'dashboard' | 'analytics' | 'hotspots' | 'help' | 'docs';

const TAB_TO_PATH: Record<ActiveTab, string> = {
  dashboard: '/dashboard',
  hotspots: '/map',
  analytics: '/stats',
  help: '/help',
  docs: '/docs',
};

const VALID_STATION_IDS = VALID_COUNTERS;

const FALLBACK_ACTIVE_DEVICES = [
  { id: 'CB1101', properties: { device_name: 'CB1101', road_en: 'Avenue des Arts 26' } },
  { id: 'CB1142', properties: { device_name: 'CB1142', road_en: 'Rue de la Loi 130' } },
  { id: 'CB1143', properties: { device_name: 'CB1143', road_en: 'Rue de la Loi 145' } },
  { id: 'CB2105', properties: { device_name: 'CB2105', road_en: 'Boulevard Poincaré 75' } },
  { id: 'CAT17', properties: { device_name: 'CAT17', road_en: 'Quai de Veeweyde 11' } },
  { id: 'CB02411', properties: { device_name: 'CB02411', road_en: 'Chaussée de Vilvorde' } },
  { id: 'CB1599', properties: { device_name: 'CB1599', road_en: 'Avenue Franklin Roosevelt 48' } },
  { id: 'CB1699', properties: { device_name: 'CB1699', road_en: 'Avenue Franklin Roosevelt 19' } },
  { id: 'CEE016', properties: { device_name: 'CEE016', road_en: 'Avenue Général Jacques 210' } },
  { id: 'CEK049', properties: { device_name: 'CEK049', road_en: 'Boulevard Général Jacques VUB' } },
  { id: 'CEK18', properties: { device_name: 'CEK18', road_en: 'Avenue de Tervueren 28' } },
  { id: 'CEK31', properties: { device_name: 'CEK31', road_en: 'Avenue des Nerviens 135' } },
  { id: 'CEV011', properties: { device_name: 'CEV011', road_en: 'Avenue Léopold III' } },
  { id: 'CJE181', properties: { device_name: 'CJE181', road_en: "Avenue de l'Exposition" } },
  { id: 'CJM90', properties: { device_name: 'CJM90', road_en: 'Quai des Charbonnages 8' } },
  { id: 'CLW239', properties: { device_name: 'CLW239', road_en: 'Boulevard de la Woluwe 34' } },
  { id: 'COM205', properties: { device_name: 'COM205', road_en: 'Boulevard du Souverain 213' } },
  { id: 'CVT387', properties: { device_name: 'CVT387', road_en: 'Rue de Hal 164' } },
];

function extractHashRouteAndQuery(hash: string): { route: string; query: string } {
  if (!hash || typeof hash !== 'string') return { route: '', query: '' };
  const stripped = hash.startsWith('#') ? hash.slice(1) : hash;
  const qIdx = stripped.indexOf('?');
  if (qIdx === -1) return { route: stripped.trim(), query: '' };
  return {
    route: stripped.slice(0, qIdx).trim(),
    query: stripped.slice(qIdx + 1),
  };
}

function matchPathSegment(normalizedPath: string, segment: string): boolean {
  return normalizedPath === segment || normalizedPath.startsWith(`${segment}/`);
}

function parseTabToken(raw: string | null | undefined): ActiveTab | null {
  if (!raw || typeof raw !== 'string') return null;
  const token = raw.trim().toLowerCase().replace(/^\/+/, '').replace(/\/+$/, '');
  if (token === 'map' || token === 'hotspots') return 'hotspots';
  if (token === 'stats' || token === 'analytics') return 'analytics';
  if (token === 'help') return 'help';
  if (token === 'docs' || token === 'api-docs') return 'docs';
  if (token === 'dashboard') return 'dashboard';
  return null;
}

export function parseUrlFilterParams(search: string, hash = ''): URLSearchParams {
  const merged = new URLSearchParams();
  let effectiveSearch = typeof search === 'string' ? search : '';
  let effectiveHash = typeof hash === 'string' ? hash : '';

  const inlineHashIdx = effectiveSearch.indexOf('#');
  if (inlineHashIdx !== -1) {
    if (!effectiveHash) {
      effectiveHash = effectiveSearch.slice(inlineHashIdx);
    }
    effectiveSearch = effectiveSearch.slice(0, inlineHashIdx);
  }

  const { query: hashQuery } = extractHashRouteAndQuery(effectiveHash);
  if (hashQuery) {
    const hashParams = new URLSearchParams(hashQuery);
    hashParams.forEach((value, key) => {
      merged.set(key, value);
    });
  }

  if (effectiveSearch) {
    const cleanSearch = effectiveSearch.startsWith('?') ? effectiveSearch.slice(1) : effectiveSearch;
    if (cleanSearch) {
      const searchParams = new URLSearchParams(cleanSearch);
      searchParams.forEach((value, key) => {
        merged.set(key, value);
      });
    }
  }

  return merged;
}

export function parseTabFromUrl(pathname: string, search: string, hash = ''): ActiveTab {
  const params = parseUrlFilterParams(search, hash);
  const tabFromParam = parseTabToken(params.get('tab'));
  if (tabFromParam) return tabFromParam;

  const normalizedPath = (typeof pathname === 'string' ? pathname : '').trim().toLowerCase();
  if (matchPathSegment(normalizedPath, '/map') || matchPathSegment(normalizedPath, '/hotspots')) {
    return 'hotspots';
  }
  if (matchPathSegment(normalizedPath, '/stats') || matchPathSegment(normalizedPath, '/analytics')) {
    return 'analytics';
  }
  if (matchPathSegment(normalizedPath, '/help')) return 'help';
  if (matchPathSegment(normalizedPath, '/docs') || matchPathSegment(normalizedPath, '/api-docs')) {
    return 'docs';
  }
  if (matchPathSegment(normalizedPath, '/dashboard')) return 'dashboard';

  const inlineHashIdx = typeof search === 'string' ? search.indexOf('#') : -1;
  const effectiveHash = hash || (inlineHashIdx !== -1 ? search.slice(inlineHashIdx) : '');
  const { route } = extractHashRouteAndQuery(effectiveHash);
  if (route) {
    const hashSeg = route.replace(/^\/+/, '').split('/')[0];
    const tabFromHash = parseTabToken(hashSeg);
    if (tabFromHash) return tabFromHash;
  }

  return 'dashboard';
}

export function sanitizeStationParam(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  const upper = raw.trim().toUpperCase();
  return VALID_STATION_IDS.has(upper) ? upper : '';
}

/**
 * Resolve the primary station ID shown in the dashboard comparison banner,
 * preventing self-comparison (e.g. CB1142 vs CB1142) when no station is selected.
 */
export function resolvePrimaryCompareId(
  selectedCounterId: string,
  compareCounterId: string,
): string {
  if (selectedCounterId) return selectedCounterId;
  return compareCounterId === 'CB1142' ? 'CB1101' : 'CB1142';
}

export function parseFilterStateFromUrl(
  pathname: string,
  search: string,
  hash = '',
): { tab: ActiveTab; station: string; compare: string } {
  const params = parseUrlFilterParams(search, hash);
  const tab = parseTabFromUrl(pathname, search, hash);
  const station = sanitizeStationParam(params.get('station'));
  const rawCompare = sanitizeStationParam(params.get('compare'));
  const compare = rawCompare && rawCompare !== station ? rawCompare : '';
  return { tab, station, compare };
}

function syncDeepLinkUrl(params: {
  tab: ActiveTab;
  station: string;
  compare: string;
  lang: SupportedLang;
  push?: boolean;
}): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    url.pathname = Object.prototype.hasOwnProperty.call(TAB_TO_PATH, params.tab)
      ? TAB_TO_PATH[params.tab]
      : '/dashboard';
    url.searchParams.set('tab', params.tab);
    url.searchParams.set('lang', params.lang);
    if (params.station) {
      url.searchParams.set('station', params.station);
    } else {
      url.searchParams.delete('station');
    }
    if (params.compare) {
      url.searchParams.set('compare', params.compare);
    } else {
      url.searchParams.delete('compare');
    }
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    if (params.push) {
      window.history.pushState({}, '', nextUrl);
    } else {
      window.history.replaceState({}, '', nextUrl);
    }
  } catch {
    // Ignore history API errors in restricted environments
  }
}

/**
 * Return true when an anchor click uses a modifier key or non-primary mouse
 * button so browser native new-tab/new-window behavior is preserved.
 */
export function isModifiedNavigationClick(
  event:
    | {
        metaKey?: boolean;
        ctrlKey?: boolean;
        shiftKey?: boolean;
        altKey?: boolean;
        button?: number;
      }
    | null
    | undefined,
): boolean {
  if (!event || typeof event !== 'object') return false;
  return Boolean(
    event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (typeof event.button === 'number' && event.button !== 0),
  );
}

export default function App() {
  const { lang, setLang, t, formatNumber, getMonthShort, localizeCommune, localizeCorridor } =
    useI18n();

  const initialFilterState = useMemo(
    () =>
      typeof window !== 'undefined'
        ? parseFilterStateFromUrl(
            window.location.pathname || '',
            window.location.search || '',
            window.location.hash || '',
          )
        : { tab: 'dashboard' as ActiveTab, station: '', compare: '' },
    [],
  );

  // Start in LIGHT MODE by default per user request
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [activeTab, setActiveTab] = useState<ActiveTab>(initialFilterState.tab);
  const initialCachedBikes = useMemo(
    () =>
      readSwrCache<{ data: any; observedAt: string | null }>(
        FB_SWR_BIKES_KEY,
        isValidBikesCachePayload,
      ),
    [],
  );
  const initialCachedWeather = useMemo(
    () => readSwrCache<BrusselsWeatherReport>(FB_SWR_WEATHER_KEY, isValidWeatherCachePayload),
    [],
  );

  const [bikeData, setBikeData] = useState<any>(() => initialCachedBikes?.data ?? null);
  const [isBikeLoading, setIsBikeLoading] = useState<boolean>(() => !initialCachedBikes?.data);
  const [bikeDataSource, setBikeDataSource] = useState<string>(() =>
    initialCachedBikes?.data ? 'cache' : 'live',
  );
  const [bikeObservedAt, setBikeObservedAt] = useState<string | null>(
    () => initialCachedBikes?.observedAt ?? null,
  );
  const [devicesList, setDevicesList] = useState<any[]>([]);

  // Real Brussels Live Weather State
  const [realWeather, setRealWeather] = useState<BrusselsWeatherReport | null>(
    () => initialCachedWeather,
  );
  const [isWeatherLoading, setIsWeatherLoading] = useState<boolean>(() => !initialCachedWeather);

  // Offline / stale telemetry tracking
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false,
  );

  // Real-time streaming toggle state (OFF BY DEFAULT per user request)
  const [isStreaming, setIsStreaming] = useState<boolean>(false);

  // Gracq AI Agent Slide-Over Drawer state (lazy-loaded on first open)
  const [isChatOpen, setIsChatOpen] = useState<boolean>(false);
  const [hasOpenedChat, setHasOpenedChat] = useState<boolean>(false);

  // Deep-linkable selected counter & comparison station state
  const [selectedCounterId, setSelectedCounterId] = useState<string>(initialFilterState.station);
  const [compareCounterId, setCompareCounterId] = useState<string>(initialFilterState.compare);
  const [selectedCounterMeta, setSelectedCounterMeta] = useState<any>(null);
  const [showDetailsModal, setShowDetailsModal] = useState<boolean>(() =>
    Boolean(initialFilterState.station),
  );
  const [showInfoModal, setShowInfoModal] = useState<boolean>(false);
  const [showShareModal, setShowShareModal] = useState<boolean>(false);
  const [hasOpenedShareModal, setHasOpenedShareModal] = useState<boolean>(false);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState<boolean>(false);
  const [tabAnnouncement, setTabAnnouncement] = useState<string>('');

  const infoModalRef = useRef<HTMLDivElement | null>(null);
  const privacyDialogRef = useRef<HTMLDialogElement>(null);
  const privacyTriggerRef = useRef<HTMLElement | null>(null);
  const weatherAbortRef = useRef<AbortController | null>(null);
  const bikeAbortRef = useRef<AbortController | null>(null);

  const openPrivacyDialog = useCallback(() => {
    const dlg = privacyDialogRef.current;
    if (!dlg) return;
    try {
      if (
        typeof document !== 'undefined' &&
        typeof HTMLElement !== 'undefined' &&
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== document.body &&
        document.activeElement !== document.documentElement &&
        !dlg.contains(document.activeElement)
      ) {
        privacyTriggerRef.current = document.activeElement;
      } else {
        privacyTriggerRef.current = null;
      }
    } catch {
      privacyTriggerRef.current = null;
    }
    if (!dlg.open) {
      if (typeof dlg.showModal === 'function') {
        try {
          dlg.showModal();
        } catch {
          dlg.setAttribute('open', '');
        }
      } else {
        dlg.setAttribute('open', '');
      }
    }
    setIsPrivacyOpen(true);
  }, []);

  const closePrivacyDialog = useCallback((restoreFocus = true) => {
    const dlg = privacyDialogRef.current;
    if (!restoreFocus) {
      privacyTriggerRef.current = null;
    }
    setIsPrivacyOpen(false);
    if (dlg) {
      try {
        if (typeof dlg.close === 'function') {
          if (dlg.open) dlg.close();
        } else {
          dlg.removeAttribute('open');
        }
      } catch {
        // Ignore dialog close failures in restricted or synthetic DOM environments
      }
    }
  }, []);

  useEffect(() => {
    if (isPrivacyOpen || typeof window === 'undefined') return;
    const trigger = privacyTriggerRef.current;
    if (!trigger) return;
    privacyTriggerRef.current = null;
    const restoreFocus = () => {
      let insideHiddenAncestor = false;
      if (typeof trigger.closest === 'function') {
        try {
          insideHiddenAncestor = Boolean(trigger.closest('[hidden], [inert], [aria-hidden="true"]'));
        } catch {
          insideHiddenAncestor = false;
        }
      }
      let isAriaHidden = false;
      if (typeof trigger.getAttribute === 'function') {
        try {
          const ariaHiddenVal = trigger.getAttribute('aria-hidden');
          isAriaHidden = typeof ariaHiddenVal === 'string' && ariaHiddenVal.trim().toLowerCase() === 'true';
        } catch {
          isAriaHidden = false;
        }
      }
      let isDisabledProp = false;
      try {
        isDisabledProp = (trigger as HTMLButtonElement).disabled === true;
      } catch {
        isDisabledProp = false;
      }
      let isConnected = false;
      try {
        isConnected = Boolean(trigger.isConnected);
      } catch {
        isConnected = false;
      }
      let computedHidden = false;
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        try {
          const style = window.getComputedStyle(trigger);
          computedHidden = Boolean(
            style && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'),
          );
        } catch {
          computedHidden = false;
        }
      }
      let hasClientRects = false;
      try {
        hasClientRects = typeof trigger.getClientRects === 'function' && trigger.getClientRects().length > 0;
      } catch {
        hasClientRects = false;
      }
      const canCheckAttr = typeof trigger.hasAttribute === 'function';
      if (
        isConnected &&
        !isDisabledProp &&
        (!canCheckAttr ||
          (!trigger.hasAttribute('disabled') &&
            !trigger.hasAttribute('hidden') &&
            !trigger.hasAttribute('inert'))) &&
        !isAriaHidden &&
        !computedHidden &&
        hasClientRects &&
        !insideHiddenAncestor
      ) {
        try {
          trigger.focus();
        } catch {
          // Ignore focus restoration errors on detached/hidden nodes
        }
      }
    };
    if (typeof window.requestAnimationFrame === 'function') {
      const rafId = window.requestAnimationFrame(restoreFocus);
      return () => {
        if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
          try {
            window.cancelAnimationFrame(rafId);
          } catch {
            // Ignore cancelAnimationFrame errors in synthetic environments
          }
        }
      };
    }
    restoreFocus();
  }, [isPrivacyOpen]);

  const closeInfoModal = useCallback(() => setShowInfoModal(false), []);
  const closeChatDrawer = useCallback(() => setIsChatOpen(false), []);

  useFocusTrap({
    isOpen: showInfoModal,
    containerRef: infoModalRef,
    onClose: closeInfoModal,
  });

  useFocusTrap({
    isOpen: isPrivacyOpen,
    containerRef: privacyDialogRef,
    onClose: closePrivacyDialog,
    restoreFocus: false,
  });

  const openChatDrawer = useCallback(() => {
    setHasOpenedChat(true);
    setIsChatOpen(true);
  }, []);

  const openShareModal = useCallback(() => {
    setHasOpenedShareModal(true);
    setShowShareModal(true);
  }, []);

  // Sync theme class
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  // Keep GA4 context synchronized with current language, theme, and active tab
  useEffect(() => {
    setAnalyticsContext({ ui_lang: lang, ui_theme: theme, tab_name: activeTab });
  }, [lang, theme, activeTab]);

  // Listen to browser online/offline status
  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Sync URL on browser back/forward (popstate) and hash navigation (hashchange)
  useEffect(() => {
    const syncFromLocation = () => {
      const next = parseFilterStateFromUrl(
        window.location.pathname || '',
        window.location.search || '',
        window.location.hash || '',
      );
      setActiveTab(next.tab);
      setSelectedCounterId(next.station);
      setSelectedCounterMeta(null);
      setCompareCounterId(next.compare);
      setShowDetailsModal(Boolean(next.station));
    };

    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('hashchange', syncFromLocation);
    return () => {
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('hashchange', syncFromLocation);
    };
  }, []);

  const handleTabChange = useCallback(
    (tab: ActiveTab, _path: string, e?: React.MouseEvent) => {
      if (isModifiedNavigationClick(e)) return;
      if (e) e.preventDefault();
      if (tab !== activeTab) {
        trackEvent('tab_switch', {
          tab_name: tab,
          previous_tab: activeTab,
          ui_lang: lang,
          ui_theme: theme,
        });
        const tabLabel =
          tab === 'dashboard'
            ? t('navDashboard')
            : tab === 'hotspots'
              ? t('navMap')
              : tab === 'analytics'
                ? t('navStats')
                : tab === 'help'
                  ? t('navHelp')
                  : t('navDocs');
        setTabAnnouncement(tabLabel);
      }
      setActiveTab(tab);
      syncDeepLinkUrl({
        tab,
        station: selectedCounterId,
        compare: compareCounterId,
        lang,
        push: true,
      });
    },
    [activeTab, lang, theme, selectedCounterId, compareCounterId, t],
  );

  // Fetch Live Weather for Brussels (cancels any superseded in-flight request)
  const fetchLiveBrusselsWeather = useCallback(async () => {
    weatherAbortRef.current?.abort();
    const controller = new AbortController();
    weatherAbortRef.current = controller;
    setIsWeatherLoading(true);
    try {
      const res = await fetchWithRetry(
        '/api/weather',
        { signal: controller.signal },
        { retries: 1, timeoutMs: 8000 },
      );
      if (controller.signal.aborted) {
        cancelResponseBody(res);
        return;
      }
      if (!res.ok) {
        cancelResponseBody(res);
        setRealWeather((prev) =>
          prev
            ? { ...prev, stale: true, source: prev.source === 'fallback' ? 'fallback' : 'stale-cache' }
            : prev,
        );
        return;
      }
      const data: BrusselsWeatherReport = await res.json();
      if (controller.signal.aborted) return;
      if (isValidWeatherCachePayload(data)) {
        setRealWeather(data);
        writeSwrCache(FB_SWR_WEATHER_KEY, data);
      }
    } catch (err) {
      if (isAbortError(err)) return;
      console.error('Failed to fetch Brussels weather', err);
      setRealWeather((prev) =>
        prev
          ? { ...prev, stale: true, source: prev.source === 'fallback' ? 'fallback' : 'stale-cache' }
          : prev,
      );
    } finally {
      if (weatherAbortRef.current === controller) {
        weatherAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setIsWeatherLoading(false);
      }
    }
  }, []);

  const handleWeatherRefresh = useCallback(() => {
    trackEvent('weather_refresh', {
      weather_source: realWeather?.source || 'live',
      rideability_tier: realWeather?.rideabilityTier,
      tab_name: activeTab,
    });
    fetchLiveBrusselsWeather();
  }, [fetchLiveBrusselsWeather, realWeather, activeTab]);

  // Fetch Live Bike Data (cancels any superseded in-flight request)
  const fetchBikeData = useCallback(async () => {
    bikeAbortRef.current?.abort();
    const controller = new AbortController();
    bikeAbortRef.current = controller;
    try {
      const res = await fetchWithRetry(
        '/api/bike-data',
        { signal: controller.signal },
        { retries: 1, timeoutMs: 8000 },
      );
      if (controller.signal.aborted || !res.ok) {
        cancelResponseBody(res);
      }
      if (controller.signal.aborted) return;
      if (!res.ok) {
        setBikeDataSource('fallback');
        return;
      }
      const srcHeader = res.headers.get('X-Data-Source');
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (isPlainObject(data?.data) && Object.keys(data.data).length > 0) {
        setBikeDataSource(srcHeader || 'live');
        setBikeData(data.data);
        const requestDate =
          typeof data.requestDate === 'string' && data.requestDate ? data.requestDate : null;
        let latestCntTime: string | null = null;
        for (const entry of Object.values(data.data) as Array<{ cnt_time?: unknown }>) {
          if (
            typeof entry?.cnt_time === 'string' &&
            entry.cnt_time.length > 0 &&
            (!latestCntTime || entry.cnt_time > latestCntTime)
          ) {
            latestCntTime = entry.cnt_time;
          }
        }
        const observed = requestDate || latestCntTime;
        setBikeObservedAt(observed);
        writeSwrCache(FB_SWR_BIKES_KEY, { data: data.data, observedAt: observed });
      } else {
        setBikeDataSource((prev) =>
          prev === 'cache' || prev === 'stale-cache' ? 'stale-cache' : 'fallback',
        );
      }
    } catch (err) {
      if (isAbortError(err)) return;
      console.error('Failed to fetch bike data', err);
      setBikeDataSource('fallback');
    } finally {
      if (bikeAbortRef.current === controller) {
        bikeAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setIsBikeLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchLiveBrusselsWeather();
    return () => {
      weatherAbortRef.current?.abort();
      weatherAbortRef.current = null;
    };
  }, [fetchLiveBrusselsWeather]);

  // Initial mount fetch: prioritize critical telemetry first, defer /api/bike-devices until idle
  useEffect(() => {
    fetchBikeData();

    let cancelled = false;
    const devicesController = new AbortController();
    const fetchDevices = async () => {
      try {
        const res = await fetchWithRetry(
          '/api/bike-devices',
          { signal: devicesController.signal },
          { retries: 1, timeoutMs: 8000 },
        );
        if (cancelled || devicesController.signal.aborted) {
          cancelResponseBody(res);
          return;
        }
        if (!res.ok) {
          cancelResponseBody(res);
          return;
        }
        const data = await res.json();
        if (!cancelled && !devicesController.signal.aborted && Array.isArray(data?.features)) {
          setDevicesList(data.features);
        }
      } catch (err) {
        if (isAbortError(err)) return;
        console.error('Failed to fetch bike devices', err);
      }
    };

    const idleWindow = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof idleWindow.requestIdleCallback === 'function') {
      const idleId = idleWindow.requestIdleCallback(() => {
        void fetchDevices();
      }, { timeout: 1200 });
      return () => {
        cancelled = true;
        devicesController.abort();
        bikeAbortRef.current?.abort();
        bikeAbortRef.current = null;
        idleWindow.cancelIdleCallback?.(idleId);
      };
    }

    const timerId = window.setTimeout(() => {
      void fetchDevices();
    }, 300);
    return () => {
      cancelled = true;
      devicesController.abort();
      bikeAbortRef.current?.abort();
      bikeAbortRef.current = null;
      window.clearTimeout(timerId);
    };
  }, [fetchBikeData]);

  // Real-time 10s polling only when live streaming is enabled
  useEffect(() => {
    if (!isStreaming) return;
    const interval = setInterval(fetchBikeData, 10000);
    return () => clearInterval(interval);
  }, [isStreaming, fetchBikeData]);

  // Resolve metadata if a deep-linked station was loaded before devicesList arrived
  useEffect(() => {
    if (selectedCounterId && devicesList.length > 0 && !selectedCounterMeta) {
      const found = devicesList.find(
        (d: any) =>
          d &&
          typeof d === 'object' &&
          (d.properties?.device_name === selectedCounterId || d.id === selectedCounterId),
      );
      if (found) setSelectedCounterMeta(found);
    }
  }, [selectedCounterId, devicesList, selectedCounterMeta]);

  const toggleTheme = (newTheme: 'dark' | 'light') => {
    if (newTheme !== theme) {
      trackEvent('theme_change', { ui_theme: newTheme, tab_name: activeTab });
    }
    setTheme(newTheme);
  };

  const handleLanguageChange = (nextLang: SupportedLang) => {
    if (nextLang !== lang) {
      trackEvent('language_change', {
        ui_lang: nextLang,
        previous_lang: lang,
        tab_name: activeTab,
      });
    }
    setLang(nextLang);
  };

  const handleToggleStream = () => {
    const next = !isStreaming;
    setIsStreaming(next);
    trackEvent('stream_toggle', {
      stream_state: next ? 'on' : 'off',
      tab_name: activeTab,
    });
  };

  const handleSelectCounter = (counterId: string, meta?: any, sourceSurface = 'dashboard') => {
    if (!counterId) {
      setSelectedCounterId('');
      setSelectedCounterMeta(null);
      setShowDetailsModal(false);
      syncDeepLinkUrl({
        tab: activeTab,
        station: '',
        compare: compareCounterId,
        lang,
      });
      return;
    }

    const foundMeta =
      meta ||
      devicesList.find(
        (d: any) =>
          d &&
          typeof d === 'object' &&
          (d.properties?.device_name === counterId || d.id === counterId),
      );
    const nextCompare = compareCounterId === counterId ? '' : compareCounterId;
    const stationInfo = getStationById(counterId);
    setSelectedCounterId(counterId);
    setSelectedCounterMeta(foundMeta);
    if (nextCompare !== compareCounterId) {
      setCompareCounterId(nextCompare);
    }
    setShowDetailsModal(true);
    syncDeepLinkUrl({
      tab: activeTab,
      station: counterId,
      compare: nextCompare,
      lang,
    });
    trackEvent('station_open', {
      station_id: counterId,
      corridor_id: stationInfo?.corridor,
      source_surface: sourceSurface,
    });
  };

  const handleCompareCounter = (counterId: string) => {
    const nextCompare = compareCounterId === counterId ? '' : counterId;
    setCompareCounterId(nextCompare);
    syncDeepLinkUrl({
      tab: activeTab,
      station: selectedCounterId,
      compare: nextCompare,
      lang,
    });
    if (nextCompare) {
      trackEvent('station_duel', {
        station_id: resolvePrimaryCompareId(selectedCounterId, nextCompare),
        compare_station_id: nextCompare,
        action: 'compare_banner',
      });
    }
  };

  // Corridor & Ecological Impact Intelligence (memoized client-side rollup)
  const corridorReport = useMemo(() => computeCorridorIntelligence(bikeData), [bikeData]);

  // Dashboard reconciled totals (single source of truth shared between Hero, EcoImpactTicker & ShareSnapshotModal)
  const dashboardMetrics = useMemo(() => {
    const REFERENCE_2026_MONTHS = [
      750000, 790000, 1195000, 1200000, 1165000, 1415000, 1110000, 1105000, 1410000, 1290000,
      1140000, 940000,
    ];
    const nowUtc = new Date();
    const curMonthIdx = nowUtc.getUTCMonth();
    const curDay = nowUtc.getUTCDate();
    const daysInCurMonth = new Date(
      Date.UTC(nowUtc.getUTCFullYear(), curMonthIdx + 1, 0),
    ).getUTCDate();

    const hasLiveBikeData = Boolean(bikeData && typeof bikeData === 'object' && Object.keys(bikeData).length > 0);
    const liveTodaySum = hasLiveBikeData ? corridorReport.networkTotals.dayCount : 0;
    const liveHourSum = hasLiveBikeData ? corridorReport.networkTotals.hourCount : 0;

    const dailyPace = Math.round(REFERENCE_2026_MONTHS[curMonthIdx] / daysInCurMonth);
    const completedDaysInMonth = Math.max(0, curDay - 1);
    const completedMonthsSum = REFERENCE_2026_MONTHS.slice(0, curMonthIdx).reduce(
      (a, b) => a + b,
      0,
    );
    const reconciledYtdTotal =
      completedMonthsSum + completedDaysInMonth * dailyPace + liveTodaySum;

    const selectedEntry = selectedCounterId ? getOwnBikeEntry(bikeData, selectedCounterId) : null;
    const toFiniteOrNull = (v: unknown): number | null =>
      typeof v === 'number' && Number.isFinite(v) ? v : null;
    const heroDisplayNumber = selectedCounterId
      ? toFiniteOrNull(selectedEntry?.year_cnt)
      : hasLiveBikeData
        ? reconciledYtdTotal
        : null;
    const heroTodayNumber = selectedCounterId
      ? toFiniteOrNull(selectedEntry?.day_cnt)
      : hasLiveBikeData
        ? liveTodaySum
        : null;
    const heroHourNumber = selectedCounterId
      ? toFiniteOrNull(selectedEntry?.hour_cnt)
      : hasLiveBikeData
        ? liveHourSum
        : null;

    return {
      hasLiveBikeData,
      curMonthIdx,
      curDay,
      dailyPace,
      reconciledYtdTotal,
      effectiveTodayCount: liveTodaySum,
      effectiveHourCount: liveHourSum,
      heroDisplayNumber,
      heroTodayNumber,
      heroHourNumber,
    };
  }, [bikeData, corridorReport, selectedCounterId]);

  const hasOpenOverlay =
    showInfoModal || isPrivacyOpen || showDetailsModal || showShareModal || isChatOpen;

  const handleGlobalShortcut = useCallback(
    (action: AppShortcutAction) => {
      if (action.type === 'tab') {
        handleTabChange(action.tab, TAB_TO_PATH[action.tab]);
      } else if (action.type === 'toggle-theme') {
        const nextTheme = theme === 'dark' ? 'light' : 'dark';
        trackEvent('theme_change', { ui_theme: nextTheme, tab_name: activeTab });
        setTheme(nextTheme);
      } else if (action.type === 'toggle-chat') {
        trackEvent('cta_click', { cta_id: 'shortcut_gracq_ai', tab_name: activeTab });
        openChatDrawer();
      } else if (action.type === 'open-share') {
        trackEvent('cta_click', { cta_id: 'shortcut_share_pulse', tab_name: activeTab });
        openShareModal();
      }
    },
    [handleTabChange, theme, activeTab, openChatDrawer, openShareModal],
  );

  useAppKeyboardShortcuts({
    enabled: !hasOpenOverlay,
    onAction: handleGlobalShortcut,
  });

  const topPodiumStations = useMemo(() => {
    if (!dashboardMetrics.hasLiveBikeData) return [];
    const badges = [`🥇 ${t('rank1')}`, `🥈 ${t('rank2')}`, `🥉 ${t('rank3')}`];
    return [...corridorReport.stations]
      .filter((s) => s.liveDayCount > 0)
      .sort((a, b) => b.liveDayCount - a.liveDayCount)
      .slice(0, 3)
      .map((s, idx) => {
        const meta = STATION_META_BY_ID.get(s.stationId);
        return {
          cId: s.stationId,
          name: meta ? `${meta.street}, ${meta.postalCode}` : s.shortLabel,
          count: s.liveDayCount,
          badge: badges[idx] || `#${idx + 1}`,
          speed: `${(meta?.avgSpeedKmh ?? 18.5).toFixed(1)} km/h`,
        };
      });
  }, [corridorReport.stations, dashboardMetrics.hasLiveBikeData, t]);

  const isBikeStale = bikeDataSource === 'stale-cache' || bikeDataSource === 'fallback';
  const isWeatherStale = Boolean(realWeather?.stale || realWeather?.source === 'fallback');
  const isDataStale = isOffline || isBikeStale || isWeatherStale;

  // Base theme classes
  const isDark = theme === 'dark';
  const bgClass = isDark ? 'bg-[#05070A] text-slate-100' : 'bg-slate-50 text-slate-900';
  const cardBgClass = isDark
    ? 'bg-white/[0.03] border-white/10 text-white'
    : 'bg-white border-slate-200 text-slate-900 shadow-sm';

  // Fallback counter list
  const activeDevices = devicesList.length > 0 ? devicesList : FALLBACK_ACTIVE_DEVICES;

  const primaryCompareId = resolvePrimaryCompareId(selectedCounterId, compareCounterId);

  return (
    <div
      className={`w-full h-full font-sans overflow-hidden flex flex-col relative transition-colors duration-300 ${bgClass}`}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-emerald-700 focus:text-white focus:text-xs focus:font-bold focus:shadow-lg"
      >
        {t('skipToMainContent')}
      </a>

      {/* Lightweight Ambient Background Gradient (avoids 150px GPU blur on mobile) */}
      <div
        aria-hidden="true"
        className={`absolute inset-0 pointer-events-none ${
          isDark
            ? 'bg-[radial-gradient(circle_at_90%_90%,rgba(37,99,235,0.12),transparent_55%)]'
            : 'bg-[radial-gradient(circle_at_90%_90%,rgba(147,197,253,0.28),transparent_55%)]'
        }`}
      />

      {/* Full Page Width Top Navigation Header (Mobile-Responsive) */}
      <header
        className={`fixed top-0 left-0 right-0 w-full min-h-16 z-40 px-3 sm:px-6 py-2 border-b transition-colors flex flex-wrap items-center justify-between gap-2 shadow-sm ${
          isDark
            ? 'bg-[#15171A]/95 border-white/10 shadow-black/60'
            : 'bg-white/95 border-slate-200 shadow-slate-200/60'
        }`}
      >
        {/* Left Aligned Items: Logo, Title, Stream Toggle, Counter Selector */}
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <a
            href="https://fb.netdev.be"
            target="_self"
            className="flex items-center gap-2.5 pr-2 sm:pr-3 border-r border-slate-500/20 hover:opacity-85 transition-opacity min-h-[36px]"
            title="Open fb.netdev.be"
          >
            <img
              src="/images/fire_bike_logo_80.webp"
              alt="Fire Bike Logo"
              width={40}
              height={40}
              decoding="async"
              fetchPriority="high"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full object-cover border-2 border-amber-400/80 shadow-lg shadow-amber-500/30"
            />
            <span className="font-black text-xs sm:text-sm tracking-wide bg-gradient-to-r from-amber-500 via-emerald-600 to-teal-600 dark:from-amber-400 dark:via-emerald-400 dark:to-teal-400 bg-clip-text text-transparent whitespace-nowrap">
              {t('appTitle')}
            </span>
          </a>

          {/* Real-time Streaming ON / OFF Toggle Button (Default OFF) */}
          <button
            type="button"
            onClick={handleToggleStream}
            className={`px-2.5 py-1 min-h-[26px] text-[10px] sm:text-[11px] font-bold rounded-full flex items-center gap-1.5 transition-all cursor-pointer border ${
              isStreaming
                ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border-emerald-500/40 shadow-sm shadow-emerald-500/20'
                : 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/25 hover:text-slate-900 dark:hover:text-white'
            }`}
            title={isStreaming ? t('streamOnTooltip') : t('streamOffTooltip')}
            aria-pressed={isStreaming}
          >
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full ${
                isStreaming ? 'bg-emerald-500 animate-ping' : 'bg-slate-500'
              }`}
            />
            {isStreaming ? t('streamOn') : t('streamOff')}
          </button>

          {/* Counter Dropdown Selector */}
          <div className="hidden md:flex items-center">
            <select
              aria-label={t('allCounters', { count: activeDevices.length })}
              value={selectedCounterId}
              onChange={(e) => handleSelectCounter(e.target.value, undefined, 'header_select')}
              className={`px-3 py-1 min-h-[28px] text-xs font-bold rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 cursor-pointer border transition-all max-w-[240px] ${
                isDark
                  ? 'bg-black/80 border-white/20 text-emerald-400 hover:border-emerald-500'
                  : 'bg-slate-100 border-slate-300 text-emerald-800 hover:border-emerald-600'
              }`}
            >
              <option value="">🚴 {t('allCounters', { count: activeDevices.length })}</option>
              {activeDevices.map((dev: any) => {
                const cId = dev.properties?.device_name || dev.id;
                const shortLabel =
                  SHORT_STATION_LABELS[cId] || `${cId} — ${dev.properties?.road_en || cId}`;
                return (
                  <option key={cId} value={cId}>
                    {shortLabel}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {/* Right Aligned Items: Nav Links, Language Switcher, Share, Info, Theme Switcher */}
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <nav className="flex items-center gap-1" aria-label={t('mainNavAria')}>
            {(
              [
                { tab: 'dashboard', path: '/dashboard', label: t('navDashboard') },
                { tab: 'hotspots', path: '/map', label: t('navMap') },
                { tab: 'analytics', path: '/stats', label: t('navStats') },
                { tab: 'help', path: '/help', label: t('navHelp') },
                { tab: 'docs', path: '/docs', label: t('navDocs'), isDocs: true },
              ] as const
            ).map((item) => {
              const isActive = activeTab === item.tab;
              const activePillClass =
                item.tab === 'help'
                  ? isDark
                    ? 'bg-emerald-500/20 border border-emerald-500/30'
                    : 'bg-emerald-100'
                  : item.tab === 'docs'
                    ? isDark
                      ? 'bg-blue-500/30 border border-blue-500/40'
                      : 'bg-blue-100'
                    : isDark
                      ? 'bg-white/10'
                      : 'bg-slate-200 shadow-sm';
              const textClass = isActive
                ? item.tab === 'help'
                  ? isDark
                    ? 'text-emerald-400'
                    : 'text-emerald-800'
                  : item.tab === 'docs'
                    ? isDark
                      ? 'text-blue-400'
                      : 'text-blue-800'
                    : isDark
                      ? 'text-white'
                      : 'text-slate-900'
                : item.tab === 'docs'
                  ? isDark
                    ? 'text-blue-400 hover:text-blue-300'
                    : 'text-blue-800 hover:text-blue-950'
                  : isDark
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-700 hover:text-slate-900';

              return (
                <a
                  key={item.tab}
                  href={item.path}
                  aria-current={isActive ? 'page' : undefined}
                  aria-keyshortcuts={TAB_SHORTCUT_KEYS[item.tab]}
                  title={`${item.label} (${TAB_SHORTCUT_KEYS[item.tab]})`}
                  onClick={(e) => handleTabChange(item.tab, item.path, e)}
                  className={`relative px-2.5 py-1 min-h-[26px] inline-flex items-center rounded-full text-xs font-bold transition-colors ${textClass} ${
                    isActive
                      ? activePillClass
                      : item.tab === 'docs'
                        ? isDark
                          ? 'bg-blue-500/15 hover:bg-blue-500/25'
                          : 'bg-blue-50 hover:bg-blue-100'
                        : 'hover:bg-slate-500/10'
                  }`}
                >
                  <span className="relative z-10 flex items-center gap-1">
                    {'isDocs' in item && item.isDocs && <BookOpen size={13} aria-hidden="true" />}
                    {item.label}
                  </span>
                </a>
              );
            })}
          </nav>

          {/* Trilingual EN / FR / NL Switcher */}
          <div
            role="group"
            aria-label={t('languageLabel')}
            className={`flex items-center p-0.5 rounded-full border text-[10px] font-black ${
              isDark ? 'bg-black/50 border-white/10' : 'bg-slate-100 border-slate-200'
            }`}
          >
            {SUPPORTED_LANGS.map((code) => {
              const active = lang === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleLanguageChange(code)}
                  aria-pressed={active}
                  title={LANG_LABELS[code].native}
                  className={`relative px-2.5 py-1 min-h-[24px] min-w-[28px] inline-flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : isDark
                        ? 'text-slate-300 hover:text-white'
                        : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <span className="relative z-10">{LANG_LABELS[code].short}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 pl-1.5 border-l border-slate-500/20">
            <button
              type="button"
              onClick={() => {
                trackEvent('cta_click', { cta_id: 'header_share_pulse', tab_name: activeTab });
                openShareModal();
              }}
              className={`p-1.5 min-w-[26px] min-h-[26px] inline-flex items-center justify-center rounded-full transition-all cursor-pointer ${
                isDark
                  ? 'hover:bg-white/10 text-emerald-400'
                  : 'hover:bg-emerald-50 text-emerald-700'
              }`}
              title={`${t('sharePulse')} (S)`}
              aria-label={t('sharePulse')}
              aria-keyshortcuts="s"
            >
              <Share2 size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                trackEvent('cta_click', { cta_id: 'header_info_modal', tab_name: activeTab });
                setShowInfoModal(true);
              }}
              className={`p-1.5 min-w-[26px] min-h-[26px] inline-flex items-center justify-center rounded-full transition-all cursor-pointer ${
                isDark ? 'hover:bg-white/10 text-slate-300' : 'hover:bg-slate-100 text-slate-700'
              }`}
              title={t('dataSourcesTitle')}
              aria-label={t('dataSourcesTitle')}
            >
              <Info size={15} aria-hidden="true" />
            </button>
            <div
              role="group"
              aria-label={`${t('lightMode')} / ${t('darkMode')}`}
              className={`flex items-center gap-1 p-1 rounded-full ${
                isDark ? 'bg-black/50' : 'bg-slate-200/80'
              }`}
            >
              <button
                type="button"
                onClick={() => toggleTheme('light')}
                className={`p-1.5 min-w-[24px] min-h-[24px] inline-flex items-center justify-center rounded-full transition-all cursor-pointer ${
                  !isDark
                    ? 'bg-white shadow-md text-amber-700 font-bold'
                    : 'text-slate-300 hover:text-white'
                }`}
                title={`${t('lightMode')} (T)`}
                aria-label={t('lightMode')}
                aria-keyshortcuts="t"
                aria-pressed={!isDark}
              >
                <Sun size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => toggleTheme('dark')}
                className={`p-1.5 min-w-[24px] min-h-[24px] inline-flex items-center justify-center rounded-full transition-all cursor-pointer ${
                  isDark
                    ? 'bg-[#2A2D35] shadow-lg text-blue-400 font-bold'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
                title={`${t('darkMode')} (T)`}
                aria-label={t('darkMode')}
                aria-keyshortcuts="t"
                aria-pressed={isDark}
              >
                <Moon size={13} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Floating Trigger for Gracq AI (When Panel is Folded Away) */}
      {!isChatOpen && (
        <button
          type="button"
          onClick={() => {
            trackEvent('cta_click', { cta_id: 'open_gracq_ai', tab_name: activeTab });
            openChatDrawer();
          }}
          aria-keyshortcuts="g"
          title={`${t('gracqAssistant')} (G)`}
          className="fixed bottom-20 sm:bottom-16 right-4 sm:right-6 z-40 px-4 py-2.5 min-h-[40px] bg-blue-700 text-white rounded-2xl font-bold text-xs flex items-center gap-2 shadow-2xl hover:bg-blue-600 transition-all border border-blue-400/40 hover:scale-105 cursor-pointer"
        >
          <Sparkles size={16} className="text-amber-300 animate-pulse" aria-hidden="true" /> {t('gracqAssistant')}
        </button>
      )}

      {/* Scrollable Main Content Container */}
      <main id="main-content" tabIndex={-1} className="flex-1 w-full relative z-10 overflow-y-auto custom-scrollbar scroll-pt-28 sm:scroll-pt-20 scroll-pb-24 sm:scroll-pb-16 outline-none">
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-testid="app-tab-live-region"
          className="sr-only"
        >
          {tabAnnouncement}
        </div>
        <section className="w-full flex flex-col gap-5 sm:gap-6 p-4 sm:p-6 pt-28 sm:pt-20 pb-24 sm:pb-16 transition-all duration-300">
          {/* Stale-Data / Offline Indicator Banner */}
          {isDataStale && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-2xl border px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap text-xs ${
                isDark
                  ? 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                  : 'bg-amber-50 border-amber-300 text-amber-900'
              }`}
            >
              <div className="flex items-center gap-2">
                <AlertTriangle size={15} className="text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span className="font-semibold">
                  {isOffline
                    ? t('staleDataOffline')
                    : isBikeStale && isWeatherStale
                      ? t('staleDataBanner')
                      : isBikeStale
                        ? t('staleBikeBanner')
                        : t('staleWeatherBanner')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  fetchBikeData();
                  handleWeatherRefresh();
                }}
                className="px-2.5 py-1 min-h-[24px] rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-bold text-[11px] flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RefreshCw size={12} aria-hidden="true" /> {t('staleDataRetry')}
              </button>
            </div>
          )}

          {/* DYNAMIC TAB CONTENT */}
          <div className="flex flex-col gap-5 sm:gap-6">
              <ErrorBoundary
                resetKey={activeTab}
                isDark={isDark}
                fallbackTitle={t('errorBoundaryTitle')}
                fallbackDescription={t('errorBoundaryDescription')}
                retryLabel={t('errorBoundaryRetry')}
                reloadLabel={t('errorBoundaryReload')}
                headingId="tab-error-boundary-heading"
              >
              <Suspense fallback={<TabSkeleton isDark={isDark} />}>
          {activeTab === 'dashboard' && (
            <>
              {/* SIDE-BY-SIDE ROW 1 (RESPONSIVE): TOTAL FLOW (12 -> lg:7) + RIDEABILITY CARD (12 -> lg:5) */}
              <div className="grid grid-cols-12 gap-4 sm:gap-6 flex-none lg:min-h-[520px]">
                {/* Brussels Total Flow Card */}
                <div
                  className={`col-span-12 lg:col-span-7 border rounded-3xl p-5 relative overflow-hidden transition-colors flex flex-col justify-between gap-4 ${cardBgClass}`}
                >
                  <div className="flex justify-between items-start relative z-10 flex-wrap gap-3">
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.2em] text-emerald-700 dark:text-emerald-400 font-bold mb-1">
                        {selectedCounterId
                          ? t('counterActiveLabel', { id: selectedCounterId })
                          : t('totalFlowLabel', {
                              month: getMonthShort(dashboardMetrics.curMonthIdx),
                              day: dashboardMetrics.curDay,
                            })}
                      </p>
                      <h1
                        className={`text-4xl sm:text-5xl font-black tracking-tighter tabular-nums ${
                          isDark ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        <span className="sr-only">{t('appTitle')} — </span>
                        {dashboardMetrics.heroDisplayNumber !== null
                          ? formatNumber(dashboardMetrics.heroDisplayNumber)
                          : '—'}
                      </h1>
                      <div className="flex items-center gap-2 mt-2.5 flex-wrap tabular-nums">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1.5 ${
                            isStreaming
                              ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400'
                              : 'bg-slate-500/20 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-2 h-2 rounded-full ${
                              isStreaming ? 'bg-emerald-500 animate-ping' : 'bg-slate-500'
                            }`}
                          />
                          {isStreaming ? t('liveStreamActive') : t('liveStreamOff')}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-500/15 text-blue-700 dark:text-blue-400">
                          {dashboardMetrics.heroTodayNumber !== null
                            ? t('todayLive', { count: formatNumber(dashboardMetrics.heroTodayNumber) })
                            : isBikeLoading
                              ? t('ecoLoading')
                              : t('todayUnavailable')}
                        </span>
                        {dashboardMetrics.heroHourNumber !== null && (
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                            {t('pastHour', { count: formatNumber(dashboardMetrics.heroHourNumber) })}
                          </span>
                        )}
                        <span
                          className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}
                        >
                          {t('fullYearProj')} <strong className="tabular-nums">13.51M</strong> {t('yoyGrowth')}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-2 tabular-nums">
                        {t('heroProvenance', {
                          source:
                            bikeDataSource === 'stale-cache'
                              ? t('sourceStale')
                              : bikeDataSource === 'cache'
                                ? t('sourceCache')
                                : bikeDataSource === 'fallback'
                                  ? bikeObservedAt
                                    ? t('sourceFallback')
                                    : t('sourceUnavailable')
                                  : t('sourceLive'),
                          time: bikeObservedAt || '—',
                        })}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          trackEvent('cta_click', { cta_id: 'hero_share_pulse', tab_name: activeTab });
                          openShareModal();
                        }}
                        className={`px-3 py-2 min-h-[34px] rounded-2xl border font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer ${
                          isDark
                            ? 'bg-white/5 border-white/15 hover:border-emerald-400 text-emerald-300'
                            : 'bg-emerald-50 border-emerald-200 hover:border-emerald-600 text-emerald-800'
                        }`}
                      >
                        <Share2 size={14} aria-hidden="true" /> {t('sharePulse')}
                      </button>

                      {selectedCounterId && (
                        <button
                          type="button"
                          onClick={() => setShowDetailsModal(true)}
                          className="px-3.5 py-2 min-h-[34px] bg-emerald-700 text-white rounded-2xl font-bold text-xs flex items-center gap-1 shadow-lg shadow-emerald-500/20 hover:bg-emerald-800 transition-all cursor-pointer"
                        >
                          {t('inspectDetails')} &rarr;
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Mobile Counter Selector */}
                  <div className="md:hidden">
                    <select
                      aria-label={t('allCounters', { count: activeDevices.length })}
                      value={selectedCounterId}
                      onChange={(e) => handleSelectCounter(e.target.value, undefined, 'mobile_select')}
                      className={`w-full px-3 py-2 text-xs font-bold rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 border ${
                        isDark
                          ? 'bg-black/60 border-white/20 text-emerald-400'
                          : 'bg-slate-100 border-slate-300 text-emerald-800'
                      }`}
                    >
                      <option value="">🚴 {t('allCounters', { count: activeDevices.length })}</option>
                      {activeDevices.map((dev: any) => {
                        const cId = dev.properties?.device_name || dev.id;
                        const shortLabel =
                          SHORT_STATION_LABELS[cId] || `${cId} — ${dev.properties?.road_en || cId}`;
                        return (
                          <option key={cId} value={cId}>
                            {shortLabel}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {/* Hero Bottom 3-Column Summary Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-500/15">
                    {(() => {
                      const targetPct = Math.min(
                        100,
                        Math.max(0, (dashboardMetrics.reconciledYtdTotal / 13_510_000) * 100),
                      );
                      const leadingCorridor = corridorReport.corridors[0];
                      const leadingName = leadingCorridor
                        ? localizeCorridor(leadingCorridor.corridor)
                        : '—';
                      return (
                        <>
                          <div
                            className={`rounded-2xl p-3 border ${
                              isDark ? 'bg-black/25 border-white/10' : 'bg-slate-50 border-slate-200/80'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                              <span className="truncate">{t('heroTargetProgress')}</span>
                              <span className="text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                                {targetPct.toFixed(1)}%
                              </span>
                            </div>
                            <div
                              className="w-full h-1.5 rounded-full bg-slate-500/20 overflow-hidden mt-2"
                              role="progressbar"
                              aria-valuenow={Math.round(targetPct)}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-label={t('heroTargetProgress')}
                            >
                              <div
                                className="h-full rounded-full bg-emerald-600 transition-all duration-500"
                                style={{ width: `${targetPct}%` }}
                              />
                            </div>
                            <p className="text-[11px] font-bold mt-1.5 text-slate-700 dark:text-slate-200 tabular-nums truncate">
                              {formatNumber(dashboardMetrics.reconciledYtdTotal)} / 13.51M
                            </p>
                          </div>

                          <div
                            className={`rounded-2xl p-3 border ${
                              isDark ? 'bg-black/25 border-white/10' : 'bg-slate-50 border-slate-200/80'
                            }`}
                          >
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 truncate">
                              {t('heroLeadingCorridor')}
                            </p>
                            <p className="text-xs sm:text-sm font-black mt-1 truncate">
                              {dashboardMetrics.hasLiveBikeData ? leadingName : '—'}
                            </p>
                            <p className="text-[11px] font-bold text-blue-700 dark:text-blue-400 tabular-nums mt-0.5">
                              {dashboardMetrics.hasLiveBikeData && leadingCorridor
                                ? `${formatNumber(leadingCorridor.totalDayCount)} ${t('bikesUnit')}`
                                : '—'}
                            </p>
                          </div>

                          <div
                            className={`rounded-2xl p-3 border ${
                              isDark ? 'bg-black/25 border-white/10' : 'bg-slate-50 border-slate-200/80'
                            }`}
                          >
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 truncate">
                              {t('heroActiveNetwork')}
                            </p>
                            <p className="text-xs sm:text-sm font-black mt-1 tabular-nums">
                              {dashboardMetrics.hasLiveBikeData
                                ? t('analyticsStationsRatio', {
                                    active: corridorReport.networkTotals.activeStations,
                                    total: corridorReport.networkTotals.totalStations,
                                  })
                                : '—'}
                            </p>
                            <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                              {t('heroYtdDailyAvg', { count: formatNumber(dashboardMetrics.dailyPace) })}
                            </p>
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  {/* Deep-Linkable Station Comparison Strip (?compare=...) */}
                  {compareCounterId && (
                    <div
                      className={`rounded-2xl p-3 border flex items-center justify-between gap-3 flex-wrap text-xs ${
                        isDark
                          ? 'bg-blue-950/35 border-blue-500/30 text-slate-100'
                          : 'bg-blue-50 border-blue-200 text-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <ArrowLeftRight size={14} className="text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
                        <span className="font-bold">
                          {t('comparingBanner', {
                            primary: primaryCompareId,
                            secondary: compareCounterId,
                          })}
                        </span>
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-bold tabular-nums">
                          {primaryCompareId}:{' '}
                          {formatNumber(
                            (() => {
                              const entry = getOwnBikeEntry(bikeData, primaryCompareId);
                              return typeof entry?.day_cnt === 'number' && Number.isFinite(entry.day_cnt)
                                ? entry.day_cnt
                                : 0;
                            })(),
                          )}
                        </span>
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded-lg bg-blue-500/15 text-blue-700 dark:text-blue-400 font-bold tabular-nums">
                          {compareCounterId}:{' '}
                          {formatNumber(
                            (() => {
                              const entry = getOwnBikeEntry(bikeData, compareCounterId);
                              return typeof entry?.day_cnt === 'number' && Number.isFinite(entry.day_cnt)
                                ? entry.day_cnt
                                : 0;
                            })(),
                          )}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCompareCounter(compareCounterId)}
                        className="px-2.5 py-1 min-h-[24px] rounded-lg bg-slate-500/20 hover:bg-slate-500/30 text-[11px] font-bold cursor-pointer"
                      >
                        {t('clearCompare')}
                      </button>
                    </div>
                  )}
                </div>

                {/* Brussels Smart Rideability Card (col-span-12 lg:col-span-5, CLS-locked wrapper) */}
                <div className="col-span-12 lg:col-span-5 min-h-[540px] lg:min-h-[520px] flex flex-col [&>*]:flex-1">
                  <RideabilityCard
                    weather={realWeather}
                    isLoading={isWeatherLoading}
                    onRefresh={handleWeatherRefresh}
                    isDark={isDark}
                  />
                </div>
              </div>

              {/* ROW 2: LIVE ECOLOGICAL IMPACT & CORRIDOR PULSE TICKER (CLS-locked wrapper) */}
              <div className="min-h-[340px] sm:min-h-[300px] flex flex-col [&>*]:flex-1">
                <EcoImpactTicker
                  report={corridorReport}
                  isDark={isDark}
                  isLoading={isBikeLoading}
                  hasLiveData={dashboardMetrics.hasLiveBikeData}
                  dataSource={bikeDataSource}
                  observedAt={bikeObservedAt}
                  onSelectStation={(stationId) => handleSelectCounter(stationId, undefined, 'eco_ticker')}
                  onOpenShare={openShareModal}
                />
              </div>

              {/* ROW 3: LEADERBOARD PODIUM */}
              <div className={`p-5 sm:p-6 rounded-3xl border transition-colors min-h-[296px] ${cardBgClass}`}>
                <div className="flex justify-between items-center mb-4 flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <Award className="text-amber-500" size={20} aria-hidden="true" />
                    <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                      {t('busiestCorridors')}
                    </h2>
                  </div>
                  <a
                    href="/map"
                    onClick={(e) => {
                      trackEvent('cta_click', { cta_id: 'leaderboard_view_map', tab_name: activeTab });
                      handleTabChange('hotspots', '/map', e);
                    }}
                    className="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline py-1 min-h-[24px] inline-flex items-center gap-1"
                  >
                    {t('viewComparativeMap')} &rarr;
                  </a>
                </div>

                {topPodiumStations.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {topPodiumStations.map((item) => {
                      const pInfo = COUNTER_PHOTOS[item.cId];
                      return (
                        <button
                          key={item.cId}
                          type="button"
                          aria-label={`${item.cId} ${item.name}`}
                          onClick={() => handleSelectCounter(item.cId, undefined, 'leaderboard')}
                          className={`text-left rounded-2xl overflow-hidden border cursor-pointer group transition-all ${
                            isDark
                              ? 'border-white/10 bg-white/5 hover:border-emerald-500'
                              : 'border-slate-200 bg-slate-50 hover:border-emerald-500 shadow-sm'
                          }`}
                        >
                          <div className="h-28 w-full relative overflow-hidden bg-slate-800">
                            <img
                              src={pInfo?.photo || `/images/counters/${item.cId}.webp`}
                              alt={t('stationAltSuffix', { label: `${item.cId} — ${item.name}` })}
                              width={640}
                              height={427}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                            />
                            <div className="absolute top-2 left-2 px-2 py-0.5 bg-black/75 rounded-md text-[10px] font-bold text-amber-300">
                              {item.badge}
                            </div>
                          </div>
                          <div className="p-3.5">
                            <span className="text-[10px] font-mono font-bold text-emerald-700 dark:text-emerald-400">
                              {item.cId}
                            </span>
                            <h3 className="text-xs font-bold truncate">{item.name}</h3>
                            <div className="flex justify-between items-center mt-2 pt-2 border-t border-slate-500/20">
                              <span className="text-sm font-black text-blue-700 dark:text-blue-400 tabular-nums">
                                {formatNumber(item.count)} {t('bikesUnit')}
                              </span>
                              <span className="text-[10px] text-slate-600 dark:text-slate-400 flex items-center gap-1 tabular-nums">
                                <Gauge size={10} aria-hidden="true" /> {item.speed}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : isBikeLoading ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 animate-pulse" aria-label={t('ecoLoading')}>
                    <div className="h-[214px] rounded-2xl bg-slate-500/15" />
                    <div className="h-[214px] rounded-2xl bg-slate-500/15" />
                    <div className="h-[214px] rounded-2xl bg-slate-500/15" />
                  </div>
                ) : (
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {t('ecoUnavailable')}
                  </p>
                )}
              </div>

              {/* ROW 4: STATION GRID */}
              <div
                style={{ contentVisibility: 'auto', containIntrinsicSize: '1px 1600px' }}
                className={`border p-5 sm:p-6 rounded-3xl transition-colors ${cardBgClass}`}
              >
                <div className="flex justify-between items-center mb-4">
                  <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    {t('allStations', { count: activeDevices.length })}
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {activeDevices.map((dev: any) => {
                    const cId = dev.properties?.device_name || dev.id;
                    const shortLabel =
                      SHORT_STATION_LABELS[cId] || `${cId} — ${dev.properties?.road_en || cId}`;
                    const pInfo = COUNTER_PHOTOS[cId];
                    const liveMetric = getOwnBikeEntry(bikeData, cId);
                    const dayCnt =
                      typeof liveMetric?.day_cnt === 'number' && Number.isFinite(liveMetric.day_cnt)
                        ? liveMetric.day_cnt
                        : undefined;
                    const isSel = selectedCounterId === cId;
                    const isComparing = compareCounterId === cId;
                    const districtLabel = pInfo?.district
                      ? localizeCommune(pInfo.district)
                      : t('cityBrussels');

                    return (
                      <article
                        key={cId}
                        className={`rounded-2xl border overflow-hidden group transition-all flex flex-col ${
                          isSel
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : isComparing
                              ? 'border-blue-500 bg-blue-500/10'
                              : isDark
                                ? 'border-white/10 bg-white/5 hover:border-emerald-500/50'
                                : 'border-slate-200 bg-slate-50 hover:border-emerald-500/50 shadow-sm'
                        }`}
                      >
                        <button
                          type="button"
                          aria-label={shortLabel}
                          onClick={() => handleSelectCounter(cId, dev, 'station_grid')}
                          className="text-left w-full cursor-pointer flex-1 flex flex-col"
                        >
                          <div className="h-28 w-full relative overflow-hidden bg-slate-800">
                            <img
                              src={pInfo?.photo || `/images/counters/${cId}.webp`}
                              alt={t('stationAltSuffix', { label: shortLabel })}
                              width={640}
                              height={427}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                            />
                            <div className="absolute top-2 right-2 px-2 py-0.5 bg-black/75 rounded-md text-[10px] font-bold text-white">
                              {districtLabel}
                            </div>
                          </div>

                          <div className="p-3 pb-2 flex-1">
                            <div className="flex justify-between items-center gap-2">
                              <span className="text-[10px] font-mono font-bold text-emerald-700 dark:text-emerald-400">
                                {cId}
                              </span>
                              {dayCnt !== undefined && (
                                <span className="text-[10px] font-bold text-blue-700 dark:text-blue-400 bg-blue-500/10 px-1.5 py-0.5 rounded tabular-nums">
                                  {t('todayCount', { count: formatNumber(dayCnt) })}
                                </span>
                              )}
                            </div>
                            <h3 className="text-xs font-bold mt-0.5 truncate">{shortLabel}</h3>
                            <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-1 flex items-center gap-1">
                              <MapPin size={10} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" /> {t('inspectHistory')}
                            </p>
                          </div>
                        </button>

                        <div className="px-3 pb-3 pt-1 flex justify-end border-t border-slate-500/10">
                          <button
                            type="button"
                            onClick={() => handleCompareCounter(cId)}
                            className={`text-[10px] font-bold px-2.5 py-1 min-h-[24px] rounded border transition-colors cursor-pointer ${
                              isComparing
                                ? 'bg-blue-700 text-white border-blue-600'
                                : isDark
                                  ? 'bg-white/5 text-slate-300 border-white/15 hover:border-blue-400'
                                  : 'bg-white text-slate-700 border-slate-200 hover:border-blue-600'
                            }`}
                            title={t('compareLabel')}
                          >
                            {t('compareLabel')}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {activeTab === 'analytics' && <AnalyticsTab isDark={isDark} cardBgClass={cardBgClass} />}
          {activeTab === 'hotspots' && (
            <MapTab
              isDark={isDark}
              cardBgClass={cardBgClass}
              selectedCounterId={selectedCounterId}
              liveData={bikeData || undefined}
              onSelectCounter={(cId, meta) => handleSelectCounter(cId, meta, 'map')}
            />
          )}
          {activeTab === 'help' && <HelpTab isDark={isDark} cardBgClass={cardBgClass} />}
          {activeTab === 'docs' && <DocsTab isDark={isDark} cardBgClass={cardBgClass} />}
              </Suspense>
              </ErrorBoundary>
          </div>
        </section>
      </main>

      {/* Lazy-Loaded Gracq AI Agent Fixed Slide-Over Drawer Panel */}
      {hasOpenedChat && (
        <ErrorBoundary
          resetKey={isChatOpen ? 'chat-open' : 'chat-closed'}
          isDark={isDark}
          fallbackTitle={t('errorBoundaryTitle')}
          fallbackDescription={t('errorBoundaryDescription')}
          retryLabel={t('errorBoundaryRetry')}
          reloadLabel={t('errorBoundaryReload')}
          headingId="gracq-error-boundary-heading"
        >
          <Suspense fallback={null}>
            <GracqChatDrawer isOpen={isChatOpen} onClose={closeChatDrawer} isDark={isDark} />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Info & Data Sources Modal (ARIA + Escape + Focus Trap + Backdrop Handler) */}
      {showInfoModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="info-modal-title"
          className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4 cursor-pointer"
          onClick={(e) => {
            if (!e || e.target === e.currentTarget) closeInfoModal();
          }}
        >
          <div
            ref={infoModalRef}
            tabIndex={-1}
            className={`w-full max-w-lg p-6 rounded-3xl border shadow-2xl cursor-default outline-none ${
              isDark
                ? 'bg-[#0f172a] border-white/20 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center pb-4 border-b border-slate-500/20">
              <h2
                id="info-modal-title"
                className={`text-lg font-bold flex items-center gap-2 ${
                  isDark ? 'text-white' : 'text-slate-900'
                }`}
              >
                <Info size={18} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" /> {t('infoModalTitle')}
              </h2>
              <button
                type="button"
                onClick={closeInfoModal}
                aria-label={t('closeModal')}
                aria-keyshortcuts="Escape"
                className={`p-1.5 min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-full cursor-pointer ${
                  isDark
                    ? 'hover:bg-white/10 text-slate-300 hover:text-white'
                    : 'hover:bg-slate-100 text-slate-700 hover:text-slate-900'
                }`}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="py-4 space-y-3 text-xs leading-relaxed">
              <p className={isDark ? 'text-slate-300 font-medium' : 'text-slate-700'}>
                {t('infoModalDesc')}
              </p>

              <div className="space-y-2 pt-2">
                <a
                  href="https://bike.brussels/"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackEvent('cta_click', { cta_id: 'info_bike_brussels', tab_name: activeTab })
                  }
                  className={`flex items-center justify-between p-3 rounded-xl border transition-colors ${
                    isDark
                      ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300 hover:border-emerald-400'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:border-emerald-600'
                  }`}
                >
                  <div>
                    <p className="font-bold">{t('infoBikeBrussels')}</p>
                    <p
                      className={`text-[10px] ${
                        isDark ? 'text-emerald-400/90' : 'text-emerald-800'
                      }`}
                    >
                      {t('infoBikeBrusselsSub')}
                    </p>
                  </div>
                  <ExternalLink size={14} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                </a>

                <a
                  href="/docs"
                  onClick={(e) => {
                    if (isModifiedNavigationClick(e)) return;
                    closeInfoModal();
                    handleTabChange('docs', '/docs', e);
                  }}
                  className={`w-full flex items-center justify-between p-3 rounded-xl border transition-colors text-left ${
                    isDark
                      ? 'bg-blue-500/10 border-blue-500/40 text-blue-300 hover:border-blue-400'
                      : 'bg-blue-50 border-blue-200 text-blue-900 hover:border-blue-600'
                  }`}
                >
                  <div>
                    <p className="font-bold">{t('infoSwagger')}</p>
                    <p className={`text-[10px] ${isDark ? 'text-blue-400/90' : 'text-blue-800'}`}>
                      {t('infoSwaggerSub')}
                    </p>
                  </div>
                  <BookOpen size={14} className="text-blue-600 dark:text-blue-400" aria-hidden="true" />
                </a>

                <a
                  href="https://data.mobility.brussels/en/info/rt_counting/"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackEvent('cta_click', { cta_id: 'info_mobility_opendata', tab_name: activeTab })
                  }
                  className={`flex items-center justify-between p-3 rounded-xl border transition-colors ${
                    isDark
                      ? 'bg-slate-800/80 border-slate-700 text-slate-200 hover:border-emerald-500'
                      : 'bg-slate-100 border-slate-200 text-slate-800 hover:border-emerald-600'
                  }`}
                >
                  <div>
                    <p className="font-bold">{t('infoMobility')}</p>
                    <p className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      {t('infoMobilitySub')}
                    </p>
                  </div>
                  <ExternalLink size={14} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                </a>

                <a
                  href="https://johndoe.be/lab/bbc/"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackEvent('cta_click', { cta_id: 'info_ben_baudart', tab_name: activeTab })
                  }
                  className={`flex items-center justify-between p-3 rounded-xl border transition-colors ${
                    isDark
                      ? 'bg-slate-800/80 border-slate-700 text-slate-200 hover:border-emerald-500'
                      : 'bg-slate-100 border-slate-200 text-slate-800 hover:border-emerald-600'
                  }`}
                >
                  <div>
                    <p className="font-bold">{t('infoLab')}</p>
                    <p className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      {t('infoLabSub')}
                    </p>
                  </div>
                  <ExternalLink size={14} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                </a>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-500/20 flex justify-between items-center">
              <span className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                {t('closeHint')}
              </span>
              <button
                type="button"
                onClick={closeInfoModal}
                className="px-4 py-2 min-h-[32px] bg-emerald-700 text-white rounded-xl text-xs font-bold hover:bg-emerald-800 transition-all cursor-pointer"
              >
                {t('closeModal')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shareable Brussels Bike Pulse Snapshot & Open-Data Export Modal */}
      {hasOpenedShareModal && (
        <ErrorBoundary
          resetKey={showShareModal ? 'share-open' : 'share-closed'}
          isDark={isDark}
          fallbackTitle={t('errorBoundaryTitle')}
          fallbackDescription={t('errorBoundaryDescription')}
          retryLabel={t('errorBoundaryRetry')}
          reloadLabel={t('errorBoundaryReload')}
          headingId="share-error-boundary-heading"
        >
          <Suspense fallback={null}>
            <ShareSnapshotModal
              isOpen={showShareModal}
              onClose={() => setShowShareModal(false)}
              isDark={isDark}
              ytdTotal={dashboardMetrics.reconciledYtdTotal}
              todayTotal={dashboardMetrics.effectiveTodayCount}
              hourTotal={dashboardMetrics.effectiveHourCount}
              weather={realWeather}
              corridorReport={corridorReport}
              selectedStationId={selectedCounterId || undefined}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Counter Details Modal Drawer with Direct Counter Selector */}
      {showDetailsModal && selectedCounterId && (
        <ErrorBoundary
          resetKey={selectedCounterId}
          isDark={isDark}
          fallbackTitle={t('errorBoundaryTitle')}
          fallbackDescription={t('errorBoundaryDescription')}
          retryLabel={t('errorBoundaryRetry')}
          reloadLabel={t('errorBoundaryReload')}
          headingId="counter-details-error-boundary-heading"
        >
          <Suspense fallback={null}>
            <CounterDetails
              counterId={selectedCounterId}
              counterMeta={selectedCounterMeta}
              liveCount={getOwnBikeEntry(bikeData, selectedCounterId) ?? undefined}
              onClose={() => {
                setShowDetailsModal(false);
                setSelectedCounterId('');
                setSelectedCounterMeta(null);
                syncDeepLinkUrl({
                  tab: activeTab,
                  station: '',
                  compare: compareCounterId,
                  lang,
                });
              }}
              onSelectCounter={(cId) => handleSelectCounter(cId, undefined, 'counter_details')}
              onCompareStation={handleCompareCounter}
              isDark={isDark}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Accessible Native Privacy <dialog> */}
      <dialog
        ref={privacyDialogRef}
        aria-modal="true"
        aria-labelledby="fb-privacy-dialog-title"
        onCancel={(e) => {
          e.preventDefault();
          closePrivacyDialog();
        }}
        onClose={() => setIsPrivacyOpen(false)}
        onClick={(e) => {
          if (e.target === privacyDialogRef.current) {
            closePrivacyDialog();
          }
        }}
        className={`m-auto w-[calc(100%-2rem)] max-w-lg rounded-3xl border p-0 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-md ${
          isDark
            ? 'bg-[#0f172a] border-white/20 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        <div className="p-6">
          <div className="flex justify-between items-center pb-4 border-b border-slate-500/20">
            <h2
              id="fb-privacy-dialog-title"
              className={`text-lg font-bold flex items-center gap-2 ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}
            >
              <Info size={18} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" /> {t('privacyTitle')}
            </h2>
            <button
              type="button"
              onClick={() => closePrivacyDialog()}
              aria-label={t('closeModal')}
              aria-keyshortcuts="Escape"
              className={`p-1.5 min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-full cursor-pointer ${
                isDark
                  ? 'hover:bg-white/10 text-slate-300 hover:text-white'
                  : 'hover:bg-slate-100 text-slate-700 hover:text-slate-900'
              }`}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <div className={`py-4 space-y-2.5 text-xs leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
            <p>{t('privacyTelemetry')}</p>
            <p>{t('privacyAi')}</p>
            <p>{t('privacyStorage')}</p>
            <p>{t('privacyAnalytics')}</p>
          </div>

          <div className="pt-4 border-t border-slate-500/20 flex justify-between items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => {
                closePrivacyDialog(false);
                setShowInfoModal(true);
              }}
              className="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline py-1 min-h-[24px] cursor-pointer"
            >
              {t('privacyDataSourcesLink')}
            </button>
            <button
              type="button"
              onClick={() => closePrivacyDialog()}
              className="px-4 py-2 min-h-[32px] bg-emerald-700 text-white rounded-xl text-xs font-bold hover:bg-emerald-800 transition-all cursor-pointer"
            >
              {t('closeModal')}
            </button>
          </div>
        </div>
      </dialog>

      {/* Lean 4-Item OSS Footer */}
      <footer
        className={`border-t px-4 sm:px-8 py-2.5 md:py-0 md:h-12 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] relative z-10 ${
          isDark
            ? 'border-white/5 text-slate-300 bg-[#070a0f]'
            : 'border-slate-200 text-slate-700 bg-white/90'
        }`}
      >
        <a
          href="https://github.com/jpaquay/Brussels-Fast-Bike-Stats"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold py-1 px-1 min-h-[24px] inline-flex items-center hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline transition-colors"
        >
          {t('footerGitHub')}
        </a>
        <span aria-hidden="true" className="opacity-40">·</span>
        <span>
          {t('footerMadeWith')}{' '}
          <a
            href="https://web3.netdev.be/"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('cta_click', { cta_id: 'footer_web3', tab_name: activeTab })}
            className="font-semibold py-1 px-1 min-h-[24px] inline-flex items-center text-amber-800 dark:text-amber-400 hover:underline"
          >
            web3.netdev.be
          </a>
        </span>
        <span aria-hidden="true" className="opacity-40">·</span>
        <button
          type="button"
          onClick={() => {
            trackEvent('cta_click', { cta_id: 'footer_privacy_modal', tab_name: activeTab });
            openPrivacyDialog();
          }}
          className="font-semibold py-1 px-1 min-h-[24px] inline-flex items-center hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline transition-colors cursor-pointer"
        >
          {t('footerPrivacy')}
        </button>
        <span aria-hidden="true" className="opacity-40">·</span>
        <button
          type="button"
          data-nd-consent="1"
          onClick={() =>
            trackEvent('cta_click', { cta_id: 'footer_cookie_prefs', tab_name: activeTab })
          }
          className="font-semibold py-1 px-1 min-h-[24px] inline-flex items-center hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline transition-colors cursor-pointer"
        >
          {t('footerCookies')}
        </button>
      </footer>
    </div>
  );
}
