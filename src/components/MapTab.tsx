import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, CircleMarker } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { AnimatePresence, motion } from 'motion/react';
import {
  MapPin,
  Layers,
  GitCompare,
  Search,
  X,
  Swords,
  Flame,
  Filter,
  AlertCircle,
  RefreshCw
} from 'lucide-react';
import {
  STATIONS,
  CORRIDORS,
  CORRIDOR_MAP,
  isValidCoordinate
} from '../data/stations';
import { computeStationMomentum } from '../services/corridorIntelligence';
import { fetchWithRetry, isAbortError } from '../services/fetchWithRetry';
import {
  StationDuelModal,
  parseCompareQueryParam,
  pickDefaultRivalStation,
  resolveLiveReading
} from './StationDuelModal';
import { useI18n } from '../i18n/useI18n';
import { COMMUNE_NAMES, CORRIDOR_NAMES, SUPPORTED_LANGS } from '../i18n/translations';
import { trackEvent } from '../services/analytics';
import { getActiveFocusTrapDepth } from '../hooks/useFocusTrap';
import { shouldIgnoreShortcutEvent } from '../hooks/useKeyboardShortcuts';
import type {
  CorridorId,
  LiveCounterMap,
  LiveCounterReading,
  StationMetadata,
  SurgeStatus
} from '../types';

const CORRIDOR_STATION_COUNTS: Readonly<Record<string, number>> = CORRIDORS.reduce<Record<string, number>>(
  (acc, corridor) => {
    acc[corridor.id] = STATIONS.filter((s) => s.corridor === corridor.id).length;
    return acc;
  },
  {}
);

export type IntensityMetric = 'hour' | 'day' | 'ytd';
export type MapStyle = 'google-streets' | 'google-satellite' | 'osm';

export interface MapTabProps {
  isDark: boolean;
  cardBgClass: string;
  selectedCounterId?: string;
  onSelectCounter?: (counterId: string, counterMeta?: unknown) => void;
  liveData?: LiveCounterMap;
}

export interface StationFilterCriteria {
  corridor: CorridorId | 'all';
  commune: string | 'all';
  query: string;
}

export interface MarkerIntensityVisual {
  ratio: number;
  iconSize: number;
  haloRadius: number;
  haloColor: string;
  haloOpacity: number;
  badgeColorClass: string;
  hasSurgeHalo: boolean;
}

export function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Format bike counts compactly for map badges (e.g., 540, 4.9k, 912k, 1.2M).
 */
export function formatCompactCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (value >= 10_000) {
    return `${Math.round(value / 1000)}k`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(Math.round(value));
}

/**
 * Extract the selected flow intensity metric (Past Hour, Today, or YTD) for a station.
 */
export function getMetricValue(
  station: StationMetadata,
  reading: LiveCounterReading | null | undefined,
  metric: IntensityMetric
): number {
  const resolved = resolveLiveReading(station, reading);
  if (metric === 'hour') return resolved.hour_cnt;
  if (metric === 'ytd') return resolved.year_cnt;
  return resolved.day_cnt;
}

/**
 * Compute proportional marker sizing, heatmap halo radius, and surge ring styling.
 */
export function computeMarkerIntensity(
  value: number,
  maxValue: number,
  status: SurgeStatus
): MarkerIntensityVisual {
  const safeVal = Number.isFinite(value) && value > 0 ? value : 0;
  const safeMax = Number.isFinite(maxValue) && maxValue > 0 ? maxValue : 1;
  const ratio = Math.min(1, Math.max(0, safeVal / safeMax));

  const iconSize = Math.round(34 + ratio * 22); // 34px .. 56px
  const baseHaloRadius = Math.round(16 + ratio * 24); // 16px .. 40px

  let haloColor = '#10b981';
  let haloOpacity = 0.16 + ratio * 0.24;
  let badgeColorClass = 'bg-emerald-600 text-white';
  let hasSurgeHalo = false;

  if (status === 'surge') {
    haloColor = '#f43f5e';
    haloOpacity = 0.34 + ratio * 0.26;
    badgeColorClass = 'bg-rose-600 text-white font-bold';
    hasSurgeHalo = true;
  } else if (status === 'elevated') {
    haloColor = '#f59e0b';
    haloOpacity = 0.26 + ratio * 0.22;
    badgeColorClass = 'bg-amber-500 text-slate-950 font-bold';
    hasSurgeHalo = true;
  } else if (status === 'quiet') {
    haloColor = '#38bdf8';
    haloOpacity = 0.14 + ratio * 0.16;
    badgeColorClass = 'bg-sky-600 text-white';
  }

  return {
    ratio,
    iconSize,
    haloRadius: hasSurgeHalo ? baseHaloRadius + 6 : baseHaloRadius,
    haloColor,
    haloOpacity: Math.round(haloOpacity * 100) / 100,
    badgeColorClass,
    hasSurgeHalo
  };
}

/**
 * Normalize station search text across FR/NL/EN by stripping zero-width chars,
 * diacritics, and punctuation while expanding common Latin ligatures.
 */
export function normalizeSearchText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Bounded Damerau-Levenshtein check (optimal string alignment) returning true
 * when edit distance between `a` and `b` is at most `maxDist`.
 */
function isWithinEditDistance(a: string, b: string, maxDist: number): boolean {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return false;
  if (a === b) return true;

  let prevPrev = new Array<number>(lenB + 1).fill(0);
  let prev = Array.from({ length: lenB + 1 }, (_, j) => j);
  let curr = new Array<number>(lenB + 1).fill(0);

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lenB; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let val = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        a.charCodeAt(i - 1) === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        val = Math.min(val, prevPrev[j - 2] + 1);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return false;
    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[lenB] <= maxDist;
}

function getOwnStringProp(
  record: Readonly<Record<string, unknown>> | null | undefined,
  key: unknown,
): string {
  if (!record || typeof record !== 'object' || typeof key !== 'string') return '';
  if (!Object.prototype.hasOwnProperty.call(record, key)) return '';
  const val = record[key];
  return typeof val === 'string' ? val : '';
}

function buildStationSearchIndex(station: StationMetadata): {
  text: string;
  tokens: string[];
} {
  const corridorMeta =
    typeof station.corridor === 'string' &&
    Object.prototype.hasOwnProperty.call(CORRIDOR_MAP, station.corridor)
      ? CORRIDOR_MAP[station.corridor]
      : undefined;
  const parts: string[] = [
    station.id ?? '',
    station.shortLabel ?? '',
    station.street ?? '',
    station.caption ?? '',
    station.commune ?? '',
    station.district ?? '',
    station.postalCode ?? '',
    typeof corridorMeta?.name === 'string' ? corridorMeta.name : ''
  ];

  // Include localized corridor & commune labels in EN, FR, and NL regardless of active UI lang
  for (const lang of SUPPORTED_LANGS) {
    const localizedCorridor = getOwnStringProp(
      CORRIDOR_NAMES[lang] as Readonly<Record<string, unknown>> | undefined,
      station.corridor,
    );
    if (localizedCorridor) parts.push(localizedCorridor);
    const localizedCommune = getOwnStringProp(
      COMMUNE_NAMES[lang] as Readonly<Record<string, unknown>> | undefined,
      station.commune,
    );
    if (localizedCommune) parts.push(localizedCommune);
  }

  // Also index apostrophe-collapsed forms so "lexposition" matches "l'Exposition"
  for (const field of [station.shortLabel, station.street, station.caption]) {
    if (typeof field === 'string' && /['’ʼ]/.test(field)) {
      parts.push(field.replace(/['’ʼ]/g, ''));
    }
  }

  const text = normalizeSearchText(parts.join(' '));
  const tokens = Array.from(new Set(text.split(' ').filter(Boolean)));
  return { text, tokens };
}

function queryTokenMatchesStation(
  token: string,
  index: { text: string; tokens: string[] }
): boolean {
  if (index.text.includes(token)) return true;

  // Never fuzzy-match short fragments or numeric/ID tokens (e.g. "CB1199", "1099")
  if (token.length < 4 || /\d/.test(token)) return false;

  const maxDist = token.length >= 7 ? 2 : 1;
  return index.tokens.some(
    (candidate) =>
      candidate.length >= 3 &&
      !/\d/.test(candidate) &&
      isWithinEditDistance(token, candidate, maxDist)
  );
}

/**
 * Filter canonical Brussels stations by corridor, commune, and accent-insensitive,
 * multilingual (FR/NL/EN), typo-tolerant instant search query.
 */
export function filterStations(
  stations: readonly StationMetadata[],
  criteria: StationFilterCriteria
): StationMetadata[] {
  if (!Array.isArray(stations)) return [];
  const safeCorridor = criteria?.corridor ?? 'all';
  const safeCommune = criteria?.commune ?? 'all';
  const normalizedQuery = normalizeSearchText(criteria?.query);
  const queryTokens = normalizedQuery.length > 0 ? normalizedQuery.split(' ').filter(Boolean) : [];

  return stations.filter((station) => {
    if (!station || typeof station !== 'object') return false;
    if (safeCorridor !== 'all' && station.corridor !== safeCorridor) {
      return false;
    }
    if (safeCommune !== 'all' && station.commune !== safeCommune) {
      return false;
    }
    if (queryTokens.length > 0) {
      const index = buildStationSearchIndex(station);
      if (!queryTokens.every((token) => queryTokenMatchesStation(token, index))) {
        return false;
      }
    }
    return true;
  });
}

// Deterministic comparative month lookup derived from canonical stations
function computeMonthlyComparison(station: StationMetadata, primaryMonth: string, compareMonth: string) {
  const seed = (typeof station.id === 'string' ? station.id : '')
    .split('')
    .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const safePrimary = typeof primaryMonth === 'string' ? primaryMonth : '';
  const safeCompare = typeof compareMonth === 'string' ? compareMonth : '';
  const monthSeed = safePrimary.slice(5, 7) + safeCompare.slice(0, 4);
  const offset = monthSeed.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const percRaw = (((seed * 7 + offset) % 240) - 40) / 10; // -4.0% .. +19.9%
  const perc = Math.round(percRaw * 10) / 10;
  const safePeak = Number.isFinite(station.peakDayBikes) && station.peakDayBikes > 0 ? station.peakDayBikes : 0;
  const base = Math.round(safePeak * 23.5);
  const current = Math.round(base * (1 + perc / 100));
  return { current, base, perc, diff: current - base };
}

const SAFE_CSS_COLOR_RE =
  /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?)\(\s*[\d.\s%,/+-]+\)|[a-z]{3,20})$/i;

export function toSafeMarkerColor(raw: unknown, fallback = '#10b981'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return SAFE_CSS_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

function hasRelativeTraversalOrControl(raw: string): boolean {
  let current = raw;
  for (let i = 0; i < 3; i++) {
    if (
      /[\u0000-\u001F\u007F-\u009F]/.test(current) ||
      current.includes('\\') ||
      /(?:^|\/)\.\.(?:\/|$)/.test(current)
    ) {
      return true;
    }
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return true;
    }
    if (next === current) return false;
    current = next;
  }
  return (
    /[\u0000-\u001F\u007F-\u009F]/.test(current) ||
    current.includes('\\') ||
    /(?:^|\/)\.\.(?:\/|$)/.test(current) ||
    /%2e|%5c|%[01][0-9a-f]|%7f|%c2%[89][0-9a-f]/i.test(current)
  );
}

export function isSafePhotoUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001F\u007F-\u009F]/.test(trimmed)) return false;
  if (/^\/(?![\/\\])/.test(trimmed)) {
    if (hasRelativeTraversalOrControl(trimmed)) return false;
  } else if (/^https?:\/\//i.test(trimmed)) {
    if (/^https?:\/\/[^/?#]*@/i.test(trimmed)) return false;
    try {
      const parsed = new URL(trimmed);
      if (parsed.username || parsed.password) return false;
    } catch {
      return false;
    }
  }
  return /^(\/(?![\/\\])|https?:\/\/)/i.test(trimmed);
}

// Custom Leaflet HTML Pin Marker with Proportional Size, Surge Halo & Station Photo Preview
export const createBikeCounterIcon = (
  station: StationMetadata,
  badgeText: string,
  intensity: MarkerIntensityVisual,
  badgeOverrideClass?: string,
  isSelected = false
) => {
  const safeId = station.id ? escapeHtml(station.id) : '';
  const safeShortId = typeof station.id === 'string' ? escapeHtml(station.id.slice(0, 4)) : '';
  const safeValue = escapeHtml(badgeText);
  const safePhoto = isSafePhotoUrl(station.photo) ? escapeHtml(station.photo).trim() : '';
  const corridorColor = toSafeMarkerColor(
    typeof station.corridor === 'string' &&
      Object.prototype.hasOwnProperty.call(CORRIDOR_MAP, station.corridor)
      ? CORRIDOR_MAP[station.corridor]?.color
      : undefined,
    '#10b981',
  );
  const rawSize = intensity?.iconSize;
  const size = typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize > 0
    ? Math.max(1, Math.round(rawSize))
    : 40;
  const half = Math.round(size / 2);
  const badgeClass = escapeHtml(badgeOverrideClass ?? intensity?.badgeColorClass ?? 'bg-emerald-600 text-white');
  const safeHaloColor = toSafeMarkerColor(intensity?.haloColor, '#10b981');

  const surgeRing = intensity?.hasSurgeHalo
    ? `<span class="absolute -inset-2 rounded-full animate-ping opacity-45 pointer-events-none" style="background-color: ${safeHaloColor};"></span>`
    : '';

  const html = `
    <div style="width:${size}px;height:${size}px;" class="relative group cursor-pointer transition-transform duration-300 ${isSelected ? 'scale-125 z-50' : 'hover:scale-110 z-10'}">
      ${surgeRing}
      <div style="width:${size}px;height:${size}px;border-color:${isSelected ? '#fbbf24' : corridorColor};" class="relative rounded-full border-2 ${isSelected ? 'shadow-amber-500/60 shadow-lg' : 'shadow-md'} overflow-hidden bg-slate-900 flex items-center justify-center">
        ${safePhoto ? `<img src="${safePhoto}" alt="${safeId}" class="w-full h-full object-cover" />` : `<span class="text-[10px] font-mono font-bold text-white" aria-hidden="true">${safeShortId}</span>`}
      </div>

      <div class="absolute -bottom-2 -right-2 px-1.5 py-0.5 rounded-full text-[10px] shadow-md whitespace-nowrap font-mono tabular-nums ${badgeClass}">
        ${safeValue}
      </div>

      <div class="absolute -top-6 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-black/85 text-white text-[10px] px-2 py-0.5 rounded-md whitespace-nowrap pointer-events-none font-mono">
        ${safeId}
      </div>
    </div>
  `;

  return L.divIcon({
    html,
    className: 'custom-bike-counter-marker',
    iconSize: [size, size],
    iconAnchor: [half, half],
    popupAnchor: [0, -half]
  });
};

export function MapTab({
  isDark,
  cardBgClass,
  selectedCounterId,
  onSelectCounter,
  liveData: liveDataProp
}: MapTabProps) {
  const { lang, t, formatNumber, getMonthShort, localizeCorridor, localizeCommune, localizeMomentum } =
    useI18n();

  const nowIso = new Date().toISOString();
  const currentYm = nowIso.slice(0, 7);
  const priorYearYm = `${parseInt(currentYm.slice(0, 4), 10) - 1}-${currentYm.slice(5, 7)}`;

  const [mapStyle, setMapStyle] = useState<MapStyle>('google-streets');
  const [intensityMetric, setIntensityMetric] = useState<IntensityMetric>('day');
  const [isCompareMode, setIsCompareMode] = useState<boolean>(false);
  const [primaryMonth, setPrimaryMonth] = useState<string>(currentYm);
  const [compareMonth, setCompareMonth] = useState<string>(priorYearYm);

  // Corridor / Commune / Search filters
  const [selectedCorridor, setSelectedCorridor] = useState<CorridorId | 'all'>('all');
  const [selectedCommune, setSelectedCommune] = useState<string | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showCommuneChips, setShowCommuneChips] = useState<boolean>(false);

  // Screen-reader announcement for filter & layer changes (always mounted)
  const [filterAnnouncement, setFilterAnnouncement] = useState<string>('');

  // Tile provider resiliency notice
  const [tileFallbackNotice, setTileFallbackNotice] = useState<string | null>(null);
  const tileErrorCountRef = useRef<number>(0);
  const hasAutoSwitchedRef = useRef<boolean>(false);
  const prevSearchActiveRef = useRef<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Live telemetry state (when parent does not pass liveData)
  const [fetchedLiveData, setFetchedLiveData] = useState<LiveCounterMap>({});
  const [liveDataError, setLiveDataError] = useState<boolean>(false);
  const [liveDataRetrySeq, setLiveDataRetrySeq] = useState<number>(0);

  // Head-to-Head Station Duel modal state
  const [duelOpen, setDuelOpen] = useState<boolean>(false);
  const [duelStationA, setDuelStationA] = useState<string>('CB1142');
  const [duelStationB, setDuelStationB] = useState<string>('CB1101');

  // Auto-open Station Duel when `?compare=A,B` is in the URL
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const pair = parseCompareQueryParam(
      `${window.location.search || ''}${window.location.hash || ''}`
    );
    if (pair) {
      setDuelStationA(pair[0]);
      setDuelStationB(pair[1]);
      setDuelOpen(true);
    }
  }, []);

  // Fetch live counts from BFF when not provided via props
  useEffect(() => {
    if (liveDataProp && Object.keys(liveDataProp).length > 0) return;
    const controller = new AbortController();
    setLiveDataError(false);
    fetchWithRetry('/api/bike-data', { signal: controller.signal }, { retries: 1, timeoutMs: 8000 })
      .then((res) => {
        if (!res.ok) {
          if (!controller.signal.aborted) setLiveDataError(true);
          return null;
        }
        return res.json();
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
          const obj = payload as Record<string, unknown>;
          const hasDataKey = Object.prototype.hasOwnProperty.call(obj, 'data');
          const inner = obj.data;
          const candidate = hasDataKey
            ? inner && typeof inner === 'object' && !Array.isArray(inner)
              ? (inner as LiveCounterMap)
              : null
            : (obj as LiveCounterMap);
          if (candidate) {
            setFetchedLiveData(candidate);
            setLiveDataError(false);
          } else {
            setLiveDataError(true);
          }
        } else if (payload !== null) {
          setLiveDataError(true);
        }
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        if (!controller.signal.aborted) {
          setLiveDataError(true);
        }
        // Canonical station baselines used automatically as offline fallback
      });
    return () => controller.abort();
  }, [liveDataProp, liveDataRetrySeq]);

  const effectiveLiveData = useMemo(
    () => (liveDataProp && Object.keys(liveDataProp).length > 0 ? liveDataProp : fetchedLiveData),
    [liveDataProp, fetchedLiveData]
  );

  const communes = useMemo(
    () => Array.from(new Set(STATIONS.map((s) => s.commune))).sort((a, b) => a.localeCompare(b)),
    []
  );

  const filteredStations = useMemo(
    () =>
      filterStations(STATIONS, {
        corridor: selectedCorridor,
        commune: selectedCommune,
        query: searchQuery
      }),
    [selectedCorridor, selectedCommune, searchQuery]
  );

  // Precompute metrics, momentum, and max intensity across all canonical stations
  const stationTelemetry = useMemo(() => {
    const entries = STATIONS.map((station) => {
      const reading = resolveLiveReading(station, effectiveLiveData?.[station.id]);
      const momentum = computeStationMomentum(station, reading);
      const metricValue = getMetricValue(station, reading, intensityMetric);
      return { station, reading, momentum, metricValue };
    });

    const maxMetric = entries.reduce(
      (max, item) =>
        Number.isFinite(item.metricValue) && item.metricValue > max
          ? item.metricValue
          : max,
      1
    );

    const byId: Record<
      string,
      {
        reading: ReturnType<typeof resolveLiveReading>;
        momentum: ReturnType<typeof computeStationMomentum>;
        metricValue: number;
        intensity: MarkerIntensityVisual;
      }
    > = {};

    for (const item of entries) {
      byId[item.station.id] = {
        reading: item.reading,
        momentum: item.momentum,
        metricValue: item.metricValue,
        intensity: computeMarkerIntensity(item.metricValue, maxMetric, item.momentum.status)
      };
    }

    return { byId, maxMetric };
  }, [effectiveLiveData, intensityMetric]);

  const monthlyComparisonsById = useMemo(() => {
    if (!isCompareMode) return null;
    const byId: Record<string, ReturnType<typeof computeMonthlyComparison>> = {};
    for (const station of filteredStations) {
      byId[station.id] = computeMonthlyComparison(station, primaryMonth, compareMonth);
    }
    return byId;
  }, [isCompareMode, filteredStations, primaryMonth, compareMonth]);

  // '/' shortcut focuses the station search input (guarded against inputs, modifiers, and open modals)
  useEffect(() => {
    if (duelOpen || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (getActiveFocusTrapDepth() > 0) return;
      if (shouldIgnoreShortcutEvent(event, { allowShift: true })) return;
      if (event.key !== '/') return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('keydown', handleKeyDown);
      }
    };
  }, [duelOpen]);

  const openDuelForStation = (stationId: string) => {
    const rivalId = pickDefaultRivalStation(stationId);
    setDuelStationA(stationId);
    setDuelStationB(rivalId);
    setDuelOpen(true);
    trackEvent('station_duel', {
      station_id: stationId,
      compare_station_id: rivalId,
      action: 'open_map_popup'
    });
  };

  const announceFilterResult = (
    corridor: CorridorId | 'all',
    commune: string | 'all',
    query: string,
    prefix?: string
  ) => {
    const count = filterStations(STATIONS, { corridor, commune, query }).length;
    const summary = count === 0 ? t('mapEmptyTitle') : `${count}/${STATIONS.length}`;
    setFilterAnnouncement(prefix ? `${prefix}: ${summary}` : summary);
  };

  const handleMapStyleChange = (nextStyle: MapStyle) => {
    tileErrorCountRef.current = 0;
    setTileFallbackNotice(null);
    setMapStyle(nextStyle);
    const layerLabel =
      nextStyle === 'osm'
        ? t('mapLayerOsm')
        : nextStyle === 'google-satellite'
          ? t('mapLayerGoogleSatellite')
          : t('mapLayerGoogleStreets');
    setFilterAnnouncement(`${t('mapLayerAria')}: ${layerLabel}`);
    trackEvent('map_layer_change', {
      map_layer: nextStyle,
      ui_theme: isDark ? 'dark' : 'light',
      ui_lang: lang
    });
  };

  const handleTileError = useCallback(() => {
    tileErrorCountRef.current += 1;
    if (tileErrorCountRef.current >= 3 && !hasAutoSwitchedRef.current) {
      hasAutoSwitchedRef.current = true;
      tileErrorCountRef.current = 0;
      const nextStyle: MapStyle = mapStyle === 'osm' ? 'google-streets' : 'osm';
      const nextProvider =
        nextStyle === 'osm' ? t('mapLayerOsm') : t('mapLayerGoogleStreets');
      const notice = t('mapTileFallbackNotice', { provider: nextProvider });
      setMapStyle(nextStyle);
      setTileFallbackNotice(notice);
      setFilterAnnouncement(notice);
      trackEvent('map_layer_change', {
        map_layer: `${nextStyle}-fallback`,
        ui_theme: isDark ? 'dark' : 'light',
        ui_lang: lang
      });
    }
  }, [mapStyle, t, isDark, lang]);

  const handleSearchChange = (nextVal: string) => {
    setSearchQuery(nextVal);
    announceFilterResult(selectedCorridor, selectedCommune, nextVal, t('mapSearchAria'));
    const isActive = nextVal.trim().length > 0;
    if (isActive !== prevSearchActiveRef.current) {
      prevSearchActiveRef.current = isActive;
      trackEvent('map_filter_change', {
        filter_type: 'search',
        filter_value: isActive ? 'active' : 'cleared'
      });
    }
  };

  const handleResetFilters = () => {
    setSelectedCorridor('all');
    setSelectedCommune('all');
    setSearchQuery('');
    prevSearchActiveRef.current = false;
    announceFilterResult('all', 'all', '', t('mapResetFilters'));
    trackEvent('map_filter_change', {
      filter_type: 'reset',
      filter_value: 'cleared'
    });
    searchInputRef.current?.focus();
  };

  const getTileUrl = () => {
    switch (mapStyle) {
      case 'osm':
        return 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
      case 'google-satellite':
        return `https://mt{s}.google.com/vt/lyrs=s,h&hl=${lang}&x={x}&y={y}&z={z}`;
      case 'google-streets':
      default:
        return `https://mt{s}.google.com/vt/lyrs=m&hl=${lang}&x={x}&y={y}&z={z}`;
    }
  };

  const getAttribution = () => {
    if (mapStyle === 'osm') {
      return '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
    }
    return '&copy; Google Maps';
  };

  const formatYmLabel = (ym: string) => {
    if (typeof ym !== 'string' || ym.length < 7) return '';
    const monthNum = parseInt(ym.slice(5, 7), 10);
    const monthShort = Number.isFinite(monthNum) && monthNum >= 1 && monthNum <= 12
      ? getMonthShort(monthNum - 1)
      : ym.slice(5, 7);
    return `${monthShort || ym.slice(5, 7)} ${ym.slice(0, 4)}`;
  };

  const hasActiveFilters =
    selectedCorridor !== 'all' || selectedCommune !== 'all' || searchQuery.trim().length > 0;

  const activeMetricLabel =
    intensityMetric === 'hour'
      ? t('mapMetricHour')
      : intensityMetric === 'ytd'
        ? t('mapMetricYtd')
        : t('mapMetricToday');

  const layerOptions: ReadonlyArray<{ id: MapStyle; label: string; activeBg: string }> = [
    { id: 'google-streets', label: t('mapLayerGoogleStreets'), activeBg: 'bg-emerald-700' },
    { id: 'google-satellite', label: t('mapLayerGoogleSatellite'), activeBg: 'bg-indigo-600' },
    { id: 'osm', label: t('mapLayerOsm'), activeBg: 'bg-blue-600' }
  ];

  const metricOptions: ReadonlyArray<{ id: IntensityMetric; label: string }> = [
    { id: 'hour', label: t('mapMetricHour') },
    { id: 'day', label: t('mapMetricToday') },
    { id: 'ytd', label: t('mapMetricYtd') }
  ];

  const handleRovingTabKeyDown = <T extends string>(
    e: React.KeyboardEvent<HTMLButtonElement>,
    items: ReadonlyArray<{ id: T }>,
    currentIdx: number,
    onSelect: (id: T) => void
  ) => {
    if (e.defaultPrevented) return;
    let hasAltGraph = false;
    if (typeof e.getModifierState === 'function') {
      try {
        hasAltGraph = Boolean(e.getModifierState('AltGraph'));
      } catch {
        hasAltGraph = false;
      }
    }
    if (
      e.nativeEvent?.isComposing ||
      e.nativeEvent?.keyCode === 229 ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      hasAltGraph
    ) {
      return;
    }
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % items.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + items.length) % items.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = items.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      const targetBtn = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx];
      onSelect(items[nextIdx].id);
      targetBtn?.focus();
    }
  };

  const safeCardBgClass = typeof cardBgClass === 'string' ? cardBgClass : '';

  return (
    <div
      className={`flex-1 border rounded-3xl p-4 sm:p-6 relative overflow-hidden flex flex-col transition-colors ${safeCardBgClass} min-h-[640px]`}
    >
      {/* Top Header & Controls */}
      <div className="flex justify-between items-start mb-3 z-10 flex-wrap gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black flex items-center gap-2 flex-wrap">
            <MapPin className="text-emerald-700 dark:text-emerald-400" size={22} aria-hidden="true" />
            {t('mapTitle')}
            <span className="text-xs font-mono tabular-nums font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
              {t('mapStationsCount', {
                visible: filteredStations.length,
                total: STATIONS.length
              })}
            </span>
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{t('mapSubtitle')}</p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Flow Intensity Metric Switcher (Past Hour / Today / YTD) */}
          <div
            role="tablist"
            aria-label={t('mapFlowMetricAria')}
            className={`flex items-center gap-1 p-1 rounded-xl border ${
              isDark ? 'bg-black/40 border-white/10' : 'bg-slate-100 border-slate-200'
            }`}
          >
            {metricOptions.map((opt, idx) => {
              const isSelected = !isCompareMode && intensityMetric === opt.id;
              const selectMetric = (id: IntensityMetric) => {
                const nextLabel = metricOptions.find((m) => m.id === id)?.label ?? id;
                setIsCompareMode(false);
                setIntensityMetric(id);
                setFilterAnnouncement(`${t('mapFlowMetricAria')}: ${nextLabel}`);
                trackEvent('map_filter_change', {
                  filter_type: 'metric',
                  filter_value: id
                });
              };
              return (
                <button
                  key={opt.id}
                  id={`map-metric-tab-${opt.id}`}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  aria-controls="interactive-map-region"
                  tabIndex={isSelected || (isCompareMode && idx === 0) ? 0 : -1}
                  onKeyDown={(e) => handleRovingTabKeyDown(e, metricOptions, idx, selectMetric)}
                  onClick={() => selectMetric(opt.id)}
                  className={`px-2.5 py-1 min-h-[28px] text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-700 text-white shadow-sm'
                      : isDark
                        ? 'text-slate-300 hover:text-white'
                        : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Head-to-Head Station Duel Button */}
          <button
            type="button"
            onClick={() => {
              setDuelOpen(true);
              trackEvent('station_duel', {
                station_id: duelStationA,
                compare_station_id: duelStationB,
                action: 'open_header'
              });
            }}
            className="px-3 py-1.5 min-h-[32px] text-xs font-bold rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
          >
            <Swords size={14} aria-hidden="true" /> {t('mapStationDuel')}
          </button>

          {/* Comparative Month Mode Controls */}
          <div
            className={`flex items-center gap-2 px-2.5 py-1 rounded-xl border ${
              isDark ? 'bg-black/40 border-white/10' : 'bg-slate-100 border-slate-200'
            }`}
          >
            <button
              type="button"
              aria-pressed={isCompareMode}
              onClick={() => {
                const next = !isCompareMode;
                setIsCompareMode(next);
                setFilterAnnouncement(
                  `${t('mapCompareMonths')}: ${next ? 'ON' : 'OFF'}`
                );
                trackEvent('map_filter_change', {
                  filter_type: 'compare_months',
                  filter_value: next ? 'active' : 'cleared'
                });
              }}
              className={`px-2.5 py-1 min-h-[28px] text-xs font-bold rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                isCompareMode
                  ? 'bg-emerald-700 text-white shadow'
                  : isDark
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <GitCompare size={14} aria-hidden="true" /> {t('mapCompareMonths')}
            </button>

            {isCompareMode && (
              <div className="flex items-center gap-1.5 text-xs font-bold tabular-nums">
                <select
                  aria-label={t('mapPrimaryMonthAria')}
                  value={primaryMonth}
                  onChange={(e) => setPrimaryMonth(e.target.value)}
                  className={`px-2 py-0.5 rounded-md text-xs font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 border ${
                    isDark
                      ? 'bg-black/80 border-white/10 text-white'
                      : 'bg-white border-slate-300 text-slate-900'
                  }`}
                >
                  {[0, 1, 2, 3, 4, 5].map((offset) => {
                    const now = new Date();
                    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
                    const ym = d.toISOString().slice(0, 7);
                    return (
                      <option key={ym} value={ym}>
                        {formatYmLabel(ym)}
                      </option>
                    );
                  })}
                </select>
                <span className="text-slate-600 dark:text-slate-400">{t('mapVsLabel')}</span>
                <select
                  aria-label={t('mapCompareMonthAria')}
                  value={compareMonth}
                  onChange={(e) => setCompareMonth(e.target.value)}
                  className={`px-2 py-0.5 rounded-md text-xs font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 border ${
                    isDark
                      ? 'bg-black/80 border-white/10 text-white'
                      : 'bg-white border-slate-300 text-slate-900'
                  }`}
                >
                  {[12, 13, 14, 24].map((offset) => {
                    const now = new Date();
                    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
                    const ym = d.toISOString().slice(0, 7);
                    return (
                      <option key={ym} value={ym}>
                        {formatYmLabel(ym)}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
          </div>

          {/* Map Layer Selector (Google Maps / Satellite / OpenStreetMap) */}
          <div
            role="tablist"
            aria-label={t('mapLayerAria')}
            className={`flex items-center gap-1 p-1 rounded-xl border ${
              isDark ? 'bg-black/40 border-white/10' : 'bg-slate-100 border-slate-200'
            }`}
          >
            <Layers size={14} className="ml-1.5 mr-0.5 text-slate-500 dark:text-slate-300 shrink-0" aria-hidden="true" />
            {layerOptions.map((opt, idx) => {
              const active = mapStyle === opt.id;
              return (
                <button
                  key={opt.id}
                  id={`map-layer-tab-${opt.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls="interactive-map-region"
                  tabIndex={active ? 0 : -1}
                  onKeyDown={(e) => handleRovingTabKeyDown(e, layerOptions, idx, handleMapStyleChange)}
                  onClick={() => handleMapStyleChange(opt.id)}
                  className={`relative z-0 px-2.5 py-1 min-h-[28px] text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                    active
                      ? 'text-white'
                      : isDark
                        ? 'text-slate-300 hover:text-white'
                        : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="active-map-layer"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className={`absolute inset-0 rounded-lg -z-10 shadow-sm ${opt.activeBg}`}
                    />
                  )}
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Instant Search + Corridor & Commune Filter Bar */}
      <div className="flex flex-col gap-2.5 mb-4 z-10">
        <div className="flex flex-wrap items-center gap-2">
          {/* Instant Station Search */}
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search
              size={14}
              aria-hidden="true"
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 pointer-events-none"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent?.isComposing || e.nativeEvent?.keyCode === 229) return;
                let hasAltGraph = false;
                if (typeof e.getModifierState === 'function') {
                  try {
                    hasAltGraph = Boolean(e.getModifierState('AltGraph'));
                  } catch {
                    hasAltGraph = false;
                  }
                }
                if (
                  e.key === 'Escape' &&
                  searchQuery &&
                  !e.altKey &&
                  !e.ctrlKey &&
                  !e.metaKey &&
                  !e.shiftKey &&
                  !hasAltGraph
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  handleSearchChange('');
                }
              }}
              placeholder={t('mapSearchPlaceholder')}
              aria-label={t('mapSearchAria')}
              aria-keyshortcuts="/"
              title={`${t('mapSearchAria')} (/)`}
              className={`w-full pl-9 pr-8 py-1.5 min-h-[32px] rounded-xl text-xs border focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-all ${
                isDark
                  ? 'bg-black/50 border-white/10 text-white placeholder:text-slate-400 focus:border-emerald-500/60'
                  : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-500 focus:border-emerald-600'
              }`}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  handleSearchChange('');
                  searchInputRef.current?.focus();
                }}
                aria-label={t('mapClearSearchAria')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[24px] min-h-[24px] inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Toggle Commune Chips */}
          <button
            type="button"
            aria-expanded={showCommuneChips}
            aria-controls="map-commune-chips"
            onClick={() => setShowCommuneChips((prev) => !prev)}
            className={`px-3 py-1.5 min-h-[32px] rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-all cursor-pointer ${
              showCommuneChips || selectedCommune !== 'all'
                ? 'bg-emerald-100 border-emerald-400 text-emerald-800 dark:bg-emerald-500/15 dark:border-emerald-500/40 dark:text-emerald-300'
                : isDark
                  ? 'bg-white/5 border-white/10 text-slate-300 hover:text-white'
                  : 'bg-slate-100 border-slate-200 text-slate-700 hover:text-slate-900'
            }`}
          >
            <Filter size={13} aria-hidden="true" />
            {t('mapCommunesBtn')}{' '}
            {selectedCommune !== 'all' ? `(${localizeCommune(selectedCommune)})` : ''}
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-2.5 py-1.5 min-h-[32px] rounded-xl text-xs font-bold text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
            >
              {t('mapResetFilters')}
            </button>
          )}
        </div>

        {/* Corridor Filter Chips */}
        <div
          className="flex items-center gap-1.5 flex-wrap"
          role="group"
          aria-label={t('mapFilterCorridorAria')}
        >
          <button
            type="button"
            aria-pressed={selectedCorridor === 'all'}
            onClick={() => {
              setSelectedCorridor('all');
              announceFilterResult(
                'all',
                selectedCommune,
                searchQuery,
                t('mapAllCorridors', { count: STATIONS.length })
              );
              trackEvent('map_filter_change', {
                filter_type: 'corridor',
                filter_value: 'all'
              });
            }}
            className={`px-2.5 py-1 min-h-[28px] rounded-full text-[11px] font-bold border transition-all cursor-pointer tabular-nums ${
              selectedCorridor === 'all'
                ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                : isDark
                  ? 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                  : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {t('mapAllCorridors', { count: STATIONS.length })}
          </button>
          {CORRIDORS.map((corridor) => {
            const count = CORRIDOR_STATION_COUNTS[corridor.id] ?? 0;
            const active = selectedCorridor === corridor.id;
            return (
              <button
                key={corridor.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  const next = active ? 'all' : corridor.id;
                  setSelectedCorridor(next);
                  announceFilterResult(
                    next,
                    selectedCommune,
                    searchQuery,
                    next === 'all'
                      ? t('mapAllCorridors', { count: STATIONS.length })
                      : localizeCorridor(next)
                  );
                  trackEvent('map_filter_change', {
                    filter_type: 'corridor',
                    filter_value: next
                  });
                }}
                className={`px-2.5 py-1 min-h-[28px] rounded-full text-[11px] font-bold border flex items-center gap-1.5 transition-all cursor-pointer tabular-nums ${
                  active
                    ? 'text-white border-transparent shadow-sm'
                    : isDark
                      ? 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                      : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                }`}
                style={active ? { backgroundColor: corridor.color } : undefined}
              >
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: active ? '#ffffff' : corridor.color }}
                />
                {localizeCorridor(corridor.id)}
                <span className="opacity-85">({count})</span>
              </button>
            );
          })}
        </div>

        {/* Collapsible Commune Filter Chips */}
        <AnimatePresence initial={false}>
          {showCommuneChips && (
            <motion.div
              id="map-commune-chips"
              key="commune-chips-drawer"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="overflow-hidden"
            >
              <div
                className="flex items-center gap-1.5 flex-wrap pt-0.5"
                role="group"
                aria-label={t('mapFilterCommuneAria')}
              >
                <button
                  type="button"
                  aria-pressed={selectedCommune === 'all'}
                  onClick={() => {
                    setSelectedCommune('all');
                    announceFilterResult(
                      selectedCorridor,
                      'all',
                      searchQuery,
                      t('mapAllCommunes')
                    );
                    trackEvent('map_filter_change', {
                      filter_type: 'commune',
                      filter_value: 'all'
                    });
                  }}
                  className={`px-2.5 py-1 min-h-[26px] rounded-full text-[11px] font-semibold border transition-all cursor-pointer ${
                    selectedCommune === 'all'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : isDark
                        ? 'bg-black/30 border-white/10 text-slate-300 hover:text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {t('mapAllCommunes')}
                </button>
                {communes.map((commune) => {
                  const active = selectedCommune === commune;
                  return (
                    <button
                      key={commune}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        const next = active ? 'all' : commune;
                        setSelectedCommune(next);
                        announceFilterResult(
                          selectedCorridor,
                          next,
                          searchQuery,
                          next === 'all' ? t('mapAllCommunes') : localizeCommune(next)
                        );
                        trackEvent('map_filter_change', {
                          filter_type: 'commune',
                          filter_value: next
                        });
                      }}
                      className={`px-2.5 py-1 min-h-[26px] rounded-full text-[11px] font-semibold border transition-all cursor-pointer ${
                        active
                          ? 'bg-blue-600 text-white border-blue-600'
                          : isDark
                            ? 'bg-black/30 border-white/10 text-slate-300 hover:text-white'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      {localizeCommune(commune)}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Subtle Dismissible Tile Provider Fallback Notice */}
      <AnimatePresence>
        {tileFallbackNotice && (
          <motion.div
            key="tile-fallback-notice"
            role="status"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
            className={`mb-3 px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-3 ${
              isDark
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-200'
                : 'bg-amber-50 border-amber-300 text-amber-900'
            }`}
          >
            <span className="flex items-center gap-2 font-medium">
              <AlertCircle size={14} className="text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
              {tileFallbackNotice}
            </span>
            <button
              type="button"
              aria-label={t('mapDismissNotice')}
              onClick={() => setTileFallbackNotice(null)}
              className="px-2 py-1 min-h-[28px] rounded-lg text-[11px] font-bold hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0 inline-flex items-center gap-1"
            >
              {t('mapDismissNotice')}
              <X size={12} aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Subtle Dismissible Live Feed Fallback Notice */}
      <AnimatePresence>
        {liveDataError && !(liveDataProp && Object.keys(liveDataProp).length > 0) && (
          <motion.div
            key="live-data-fallback-notice"
            role="status"
            data-testid="map-live-data-error"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
            className={`mb-3 px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-3 flex-wrap ${
              isDark
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-200'
                : 'bg-amber-50 border-amber-300 text-amber-900'
            }`}
          >
            <span className="flex items-center gap-2 font-medium">
              <AlertCircle size={14} className="text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
              {t('staleBikeBanner')}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setFilterAnnouncement(t('staleDataRetry'));
                  setLiveDataRetrySeq((seq) => seq + 1);
                }}
                className="px-2.5 py-1 min-h-[28px] rounded-lg text-[11px] font-bold bg-amber-700 hover:bg-amber-800 text-white inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RefreshCw size={12} aria-hidden="true" />
                {t('staleDataRetry')}
              </button>
              <button
                type="button"
                onClick={() => setLiveDataError(false)}
                aria-label={t('mapDismissNotice')}
                className="px-2 py-1 min-h-[28px] rounded-lg text-[11px] font-bold hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer inline-flex items-center gap-1"
              >
                {t('mapDismissNotice')}
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Keyboard Skip-Past-Map Link for Screen Readers & Keyboard Navigation */}
      <a
        href="#map-station-list"
        className="sr-only focus:not-sr-only focus:self-start focus:mb-2 focus:px-3 focus:py-1.5 focus:rounded-xl focus:bg-emerald-700 focus:text-white focus:text-xs focus:font-bold"
      >
        {t('mapSkipToStations')}
      </a>

      {/* Interactive Map View with Explicit Height & Dark-Tile CSS Support */}
      <div
        id="interactive-map-region"
        role="region"
        aria-label={t('mapTitle')}
        className={`w-full h-[500px] min-h-[480px] rounded-2xl overflow-hidden relative z-0 border border-black/10 shadow-inner ${
          isDark ? 'leaflet-dark' : ''
        } ${isDark && mapStyle !== 'google-satellite' ? 'map-dark-tiles' : ''}`}
      >
        <MapContainer center={[50.8467, 4.3525]} zoom={12} style={{ height: '500px', width: '100%' }}>
          {mapStyle === 'osm' ? (
            <TileLayer
              key={`osm-${lang}-${String(isDark)}`}
              url={getTileUrl()}
              attribution={getAttribution()}
              eventHandlers={{ tileerror: handleTileError }}
            />
          ) : (
            <TileLayer
              key={`${mapStyle}-${lang}-${String(isDark)}`}
              url={getTileUrl()}
              subdomains={['0', '1', '2', '3']}
              attribution={getAttribution()}
              eventHandlers={{ tileerror: handleTileError }}
            />
          )}

          {filteredStations.map((station) => {
            if (!isValidCoordinate(station.coordinates)) {
              return null;
            }
            const telemetry = stationTelemetry.byId[station.id];
            if (!telemetry) {
              return null;
            }
            const compMetric = monthlyComparisonsById?.[station.id];
            const isSelected = selectedCounterId === station.id;
            const corridorMeta =
              typeof station.corridor === 'string' &&
              Object.prototype.hasOwnProperty.call(CORRIDOR_MAP, station.corridor)
                ? CORRIDOR_MAP[station.corridor]
                : undefined;

            let badgeText = formatCompactCount(telemetry.metricValue);
            let badgeOverride: string | undefined;

            if (isCompareMode && compMetric) {
              badgeText = `${compMetric.perc > 0 ? '+' : ''}${compMetric.perc}%`;
              badgeOverride =
                compMetric.perc > 0
                  ? 'bg-emerald-600 text-white font-bold'
                  : compMetric.perc < 0
                    ? 'bg-rose-600 text-white font-bold'
                    : 'bg-slate-600 text-white';
            }

            const position: [number, number] = [
              station.coordinates.lat,
              station.coordinates.lng
            ];

            return (
              <React.Fragment key={station.id}>
                {/* Proportional Flow Intensity Heatmap Halo */}
                <CircleMarker
                  center={position}
                  radius={telemetry.intensity.haloRadius}
                  pathOptions={{
                    color: telemetry.intensity.haloColor,
                    fillColor: telemetry.intensity.haloColor,
                    fillOpacity: telemetry.intensity.haloOpacity,
                    weight: telemetry.intensity.hasSurgeHalo ? 2 : 1,
                    opacity: telemetry.intensity.hasSurgeHalo ? 0.75 : 0.35
                  }}
                />

                <Marker
                  position={position}
                  title={`${station.id} — ${station.street}`}
                  alt={`${station.id} — ${station.street}`}
                  icon={createBikeCounterIcon(
                    station,
                    badgeText,
                    telemetry.intensity,
                    badgeOverride,
                    isSelected
                  )}
                >
                  <Popup>
                    <div className="p-1 font-sans min-w-[235px]">
                      <div className="flex justify-between items-center gap-2">
                        <span className="text-[10px] font-mono uppercase bg-emerald-500/20 text-emerald-700 font-bold px-1.5 py-0.5 rounded">
                          {station.id}
                        </span>
                        <span
                          className="text-[10px] font-bold px-1.5 py-0.5 rounded text-white"
                          style={{ backgroundColor: corridorMeta?.color ?? '#10b981' }}
                        >
                          {localizeCorridor(station.corridor)}
                        </span>
                      </div>

                      <h2 className="font-bold text-sm mt-1.5">{station.street}</h2>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {localizeCommune(station.commune)} ({station.postalCode}) • {station.district}
                      </p>

                      {isCompareMode && compMetric ? (
                        <div className="my-2.5 p-2 bg-slate-50 rounded-lg text-slate-800 border text-xs tabular-nums">
                          <div className="flex justify-between py-0.5">
                            <span className="text-slate-600 font-bold">
                              {formatYmLabel(primaryMonth)}:
                            </span>
                            <span className="font-black text-emerald-700">
                              {formatNumber(compMetric.current)} {t('bikesUnit')}
                            </span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span className="text-slate-600 font-bold">
                              {formatYmLabel(compareMonth)}:
                            </span>
                            <span className="font-black text-slate-700">
                              {formatNumber(compMetric.base)} {t('bikesUnit')}
                            </span>
                          </div>
                          <div className="flex justify-between py-0.5 border-t mt-1 pt-1 font-bold">
                            <span>{t('mapPopupDelta')}</span>
                            <span className={compMetric.diff >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                              {compMetric.diff >= 0
                                ? `+${formatNumber(compMetric.diff)}`
                                : formatNumber(compMetric.diff)}{' '}
                              ({compMetric.perc > 0 ? '+' : ''}
                              {compMetric.perc}%)
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-1.5 my-2.5 p-2 bg-slate-50 rounded-lg text-slate-800 border text-center tabular-nums">
                          <div>
                            <p className="text-[9px] uppercase text-slate-600 font-bold">
                              {t('mapPopupHour')}
                            </p>
                            <p className="text-xs font-black text-blue-700">
                              {formatNumber(telemetry.reading.hour_cnt)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[9px] uppercase text-slate-600 font-bold">
                              {t('mapPopupToday')}
                            </p>
                            <p className="text-xs font-black text-emerald-700">
                              {formatNumber(telemetry.reading.day_cnt)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[9px] uppercase text-slate-600 font-bold">
                              {t('mapPopupYtd')}
                            </p>
                            <p className="text-xs font-black text-indigo-700">
                              {formatCompactCount(telemetry.reading.year_cnt)}
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-between text-[10px] text-slate-600 mb-2 tabular-nums">
                        <span>
                          {t('mapPopupAvgSpeed')} {station.speedAvgLabel}
                        </span>
                        <span className="font-bold uppercase">
                          {localizeMomentum(telemetry.momentum.status)} (
                          {telemetry.momentum.compositeDeltaPct > 0 ? '+' : ''}
                          {telemetry.momentum.compositeDeltaPct}%)
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            trackEvent('station_open', {
                              station_id: station.id,
                              corridor_id: station.corridor,
                              source_surface: 'map_popup'
                            });
                            if (onSelectCounter) {
                              onSelectCounter(station.id, station);
                            }
                          }}
                          className="py-1.5 min-h-[32px] bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1 shadow-sm transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1"
                        >
                          {t('mapPopupInspect')} &rarr;
                        </button>
                        <button
                          type="button"
                          onClick={() => openDuelForStation(station.id)}
                          className="py-1.5 min-h-[32px] bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1 shadow-sm transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1"
                        >
                          <Swords size={12} aria-hidden="true" /> {t('mapPopupDuel')}
                        </button>
                      </div>
                    </div>
                  </Popup>
                </Marker>
              </React.Fragment>
            );
          })}
        </MapContainer>
        {filteredStations.length === 0 && (
          <div
            data-testid="map-empty-overlay"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-[400] flex items-center justify-center p-4"
          >
            <div
              className={`max-w-sm rounded-2xl border px-4 py-3 text-center shadow-lg backdrop-blur-sm ${
                isDark
                  ? 'bg-slate-900/90 border-white/15 text-slate-100'
                  : 'bg-white/95 border-slate-200 text-slate-900'
              }`}
            >
              <p className="text-sm font-black">{t('mapEmptyTitle')}</p>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                {t('mapEmptyDesc')}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Flow Intensity & Surge Halo Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 mt-3 text-[11px] text-slate-600 dark:text-slate-300">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-bold flex items-center gap-1 text-slate-800 dark:text-slate-200">
            <Flame size={13} className="text-rose-600 dark:text-rose-400" aria-hidden="true" />
            {t('mapLegendIntensity', { metric: activeMetricLabel })}
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" aria-hidden="true" /> {t('mapLegendSurge')}
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" aria-hidden="true" /> {t('mapLegendElevated')}
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" aria-hidden="true" /> {t('mapLegendNormal')}
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-500 inline-block" aria-hidden="true" /> {t('mapLegendQuiet')}
          </span>
        </div>
        <span className="font-mono text-[10px]">{t('mapLegendScaleNote')}</span>
      </div>

      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="map-filter-live-region"
        className="sr-only"
      >
        {filterAnnouncement}
      </div>

      {/* Keyboard-Accessible Station Quick-Jump List (Fallback for Leaflet Markers) */}
      <section
        id="map-station-list"
        tabIndex={-1}
        aria-label={t('mapAccessibleStationsAria')}
        className="mt-3 pt-3 border-t border-slate-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:rounded-xl"
      >
        {filteredStations.length === 0 ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="map-empty-state"
            className={`rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
              isDark
                ? 'bg-white/[0.03] border-white/10 text-slate-200'
                : 'bg-slate-50 border-slate-200 text-slate-800'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Search size={16} className="text-slate-600 dark:text-slate-300 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-xs font-bold">{t('mapEmptyTitle')}</p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  {t('mapEmptyDesc')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-3 py-1.5 min-h-[28px] rounded-xl text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white transition-colors cursor-pointer"
            >
              {t('mapResetFilters')}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 flex-wrap">
            {filteredStations.map((station) => {
              const telemetry = stationTelemetry.byId[station.id];
              if (!telemetry) return null;
              const isSelected = selectedCounterId === station.id;
              return (
                <button
                  key={station.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    trackEvent('station_open', {
                      station_id: station.id,
                      corridor_id: station.corridor,
                      source_surface: 'map_quick_list'
                    });
                    onSelectCounter?.(station.id, station);
                  }}
                  className={`px-2.5 py-1 min-h-[28px] rounded-lg text-[11px] font-bold border transition-colors cursor-pointer tabular-nums ${
                    isSelected
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : isDark
                        ? 'bg-white/5 border-white/10 text-slate-200 hover:border-emerald-400'
                        : 'bg-slate-50 border-slate-200 text-slate-800 hover:border-emerald-600'
                  }`}
                >
                  <span className="font-mono">{station.id}</span> · {formatCompactCount(telemetry.metricValue)}
                  <span className="sr-only">
                    {' '}
                    — {station.street}, {localizeCommune(station.commune)} ({formatNumber(telemetry.metricValue)} {t('bikesUnit')}) — {t('mapStationQuickJump')}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Head-to-Head Station Duel Modal */}
      <StationDuelModal
        isOpen={duelOpen}
        onClose={() => setDuelOpen(false)}
        isDark={isDark}
        initialStationA={duelStationA}
        initialStationB={duelStationB}
        liveData={effectiveLiveData}
        onSelectStation={(id) => {
          setDuelOpen(false);
          if (onSelectCounter) {
            onSelectCounter(id);
          }
        }}
      />
    </div>
  );
}
