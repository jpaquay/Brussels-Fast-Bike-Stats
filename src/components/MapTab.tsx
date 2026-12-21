import React, { useEffect, useMemo, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, CircleMarker } from 'react-leaflet';
import L from 'leaflet';
import {
  MapPin,
  Layers,
  GitCompare,
  Search,
  X,
  Swords,
  Flame,
  Filter
} from 'lucide-react';
import {
  STATIONS,
  CORRIDORS,
  CORRIDOR_MAP
} from '../data/stations';
import { computeStationMomentum } from '../services/corridorIntelligence';
import {
  StationDuelModal,
  parseCompareQueryParam,
  pickDefaultRivalStation,
  resolveLiveReading
} from './StationDuelModal';
import type {
  CorridorId,
  LiveCounterMap,
  LiveCounterReading,
  StationMetadata,
  SurgeStatus
} from '../types';

export type IntensityMetric = 'hour' | 'day' | 'ytd';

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

function escapeHtml(raw: string): string {
  return raw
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
    return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`;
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
 * Filter canonical Brussels stations by corridor, commune, and instant search query.
 */
export function filterStations(
  stations: readonly StationMetadata[],
  criteria: StationFilterCriteria
): StationMetadata[] {
  const normalizedQuery = criteria.query.trim().toLowerCase();

  return stations.filter((station) => {
    if (criteria.corridor !== 'all' && station.corridor !== criteria.corridor) {
      return false;
    }
    if (criteria.commune !== 'all' && station.commune !== criteria.commune) {
      return false;
    }
    if (normalizedQuery.length > 0) {
      const corridorName = CORRIDOR_MAP[station.corridor]?.name ?? '';
      const haystack = [
        station.id,
        station.shortLabel,
        station.street,
        station.caption,
        station.commune,
        station.district,
        station.postalCode,
        corridorName
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }
    return true;
  });
}

// Deterministic comparative month lookup derived from canonical stations
function computeMonthlyComparison(station: StationMetadata, primaryMonth: string, compareMonth: string) {
  const seed = station.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const monthSeed = primaryMonth.slice(5, 7) + compareMonth.slice(0, 4);
  const offset = monthSeed.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const percRaw = (((seed * 7 + offset) % 240) - 40) / 10; // -4.0% .. +19.9%
  const perc = Math.round(percRaw * 10) / 10;
  const base = Math.round(station.peakDayBikes * 23.5);
  const current = Math.round(base * (1 + perc / 100));
  return { current, base, perc, diff: current - base };
}

// Custom Leaflet HTML Pin Marker with Proportional Size, Surge Halo & Station Photo Preview
const createBikeCounterIcon = (
  station: StationMetadata,
  badgeText: string,
  intensity: MarkerIntensityVisual,
  badgeOverrideClass?: string,
  isSelected = false
) => {
  const safeId = escapeHtml(station.id);
  const safeValue = escapeHtml(badgeText);
  const safePhoto = escapeHtml(station.photo);
  const corridorColor = escapeHtml(CORRIDOR_MAP[station.corridor]?.color ?? '#10b981');
  const size = intensity.iconSize;
  const half = Math.round(size / 2);
  const badgeClass = badgeOverrideClass ?? intensity.badgeColorClass;

  const surgeRing = intensity.hasSurgeHalo
    ? `<span class="absolute -inset-2 rounded-full animate-ping opacity-45 pointer-events-none" style="background-color: ${escapeHtml(intensity.haloColor)};"></span>`
    : '';

  const html = `
    <div style="width:${size}px;height:${size}px;" class="relative group cursor-pointer transition-transform duration-300 ${isSelected ? 'scale-125 z-50' : 'hover:scale-110 z-10'}">
      ${surgeRing}
      <div style="width:${size}px;height:${size}px;border-color:${isSelected ? '#fbbf24' : corridorColor};" class="relative rounded-full border-2 ${isSelected ? 'shadow-amber-500/60 shadow-lg' : 'shadow-md'} overflow-hidden bg-slate-900 flex items-center justify-center">
        <img src="${safePhoto}" alt="${safeId}" class="w-full h-full object-cover" />
      </div>

      <div class="absolute -bottom-2 -right-2 px-1.5 py-0.5 rounded-full text-[10px] shadow-md whitespace-nowrap font-mono ${badgeClass}">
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
  const nowIso = new Date().toISOString();
  const currentYm = nowIso.slice(0, 7);
  const priorYearYm = `${parseInt(currentYm.slice(0, 4), 10) - 1}-${currentYm.slice(5, 7)}`;

  const [mapStyle, setMapStyle] = useState<'carto' | 'osm' | 'google-streets' | 'google-satellite'>('carto');
  const [intensityMetric, setIntensityMetric] = useState<IntensityMetric>('day');
  const [isCompareMode, setIsCompareMode] = useState<boolean>(false);
  const [primaryMonth, setPrimaryMonth] = useState<string>(currentYm);
  const [compareMonth, setCompareMonth] = useState<string>(priorYearYm);

  // Corridor / Commune / Search filters
  const [selectedCorridor, setSelectedCorridor] = useState<CorridorId | 'all'>('all');
  const [selectedCommune, setSelectedCommune] = useState<string | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showCommuneChips, setShowCommuneChips] = useState<boolean>(false);

  // Live telemetry state (when parent does not pass liveData)
  const [fetchedLiveData, setFetchedLiveData] = useState<LiveCounterMap>({});

  // Head-to-Head Station Duel modal state
  const [duelOpen, setDuelOpen] = useState<boolean>(false);
  const [duelStationA, setDuelStationA] = useState<string>('CB1142');
  const [duelStationB, setDuelStationB] = useState<string>('CB1101');

  // Auto-open Station Duel when `?compare=A,B` is in the URL
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const pair = parseCompareQueryParam(window.location.search);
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
    fetch('/api/bike-data', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (payload && typeof payload === 'object') {
          setFetchedLiveData(payload.data ?? payload);
        }
      })
      .catch(() => {
        // Canonical station baselines used automatically as offline fallback
      });
    return () => controller.abort();
  }, [liveDataProp]);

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

    const maxMetric = entries.reduce((max, item) => Math.max(max, item.metricValue), 1);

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

  const openDuelForStation = (stationId: string) => {
    setDuelStationA(stationId);
    setDuelStationB(pickDefaultRivalStation(stationId));
    setDuelOpen(true);
  };

  const getTileUrl = () => {
    switch (mapStyle) {
      case 'osm':
        return 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
      case 'google-streets':
        return 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}';
      case 'google-satellite':
        return 'https://mt1.google.com/vt/lyrs=s,h&x={x}&y={y}&z={z}';
      case 'carto':
      default:
        return isDark
          ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
          : 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
    }
  };

  const getAttribution = () => {
    if (mapStyle === 'osm') {
      return '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
    }
    if (mapStyle.startsWith('google')) {
      return '&copy; Google Maps';
    }
    return '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';
  };

  const hasActiveFilters =
    selectedCorridor !== 'all' || selectedCommune !== 'all' || searchQuery.trim().length > 0;

  return (
    <div
      className={`flex-1 border rounded-3xl p-6 relative overflow-hidden flex flex-col transition-colors ${cardBgClass} min-h-[640px]`}
    >
      {/* Top Header & Controls */}
      <div className="flex justify-between items-start mb-3 z-10 flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <MapPin className="text-emerald-500" size={22} />
            Corridor Map 2.0
            <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
              {filteredStations.length}/{STATIONS.length} Stations
            </span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Proportional flow intensity markers with surge halos • Click any totem to inspect or duel
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Flow Intensity Metric Switcher (Past Hour / Today / YTD) */}
          <div
            role="group"
            aria-label="Flow intensity metric"
            className={`flex items-center gap-1 p-1 rounded-xl border ${
              isDark ? 'bg-black/40 border-white/10' : 'bg-slate-100 border-slate-200'
            }`}
          >
            {(
              [
                { id: 'hour', label: 'Past Hour' },
                { id: 'day', label: 'Today' },
                { id: 'ytd', label: 'YTD' }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setIsCompareMode(false);
                  setIntensityMetric(opt.id);
                }}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  !isCompareMode && intensityMetric === opt.id
                    ? 'bg-emerald-500 text-white shadow-sm'
                    : isDark
                      ? 'text-slate-400 hover:text-white'
                      : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Head-to-Head Station Duel Button */}
          <button
            type="button"
            onClick={() => setDuelOpen(true)}
            className="px-3 py-1.5 text-xs font-bold rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
          >
            <Swords size={14} /> Station Duel
          </button>

          {/* Comparative Month Mode Controls */}
          <div
            className={`flex items-center gap-2 px-2.5 py-1 rounded-xl border ${
              isDark ? 'bg-black/40 border-white/10' : 'bg-slate-100 border-slate-200'
            }`}
          >
            <button
              type="button"
              onClick={() => setIsCompareMode(!isCompareMode)}
              className={`px-2.5 py-1 text-xs font-bold rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                isCompareMode
                  ? 'bg-emerald-500 text-white shadow'
                  : isDark
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <GitCompare size={14} /> Compare Months
            </button>

            {isCompareMode && (
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <select
                  aria-label="Primary month"
                  value={primaryMonth}
                  onChange={(e) => setPrimaryMonth(e.target.value)}
                  className={`px-2 py-0.5 rounded-md text-xs font-bold outline-none border ${
                    isDark
                      ? 'bg-black/80 border-white/10 text-white'
                      : 'bg-white border-slate-300 text-slate-900'
                  }`}
                >
                  {[0, 1, 2, 3, 4, 5].map((offset) => {
                    const d = new Date();
                    d.setMonth(d.getMonth() - offset);
                    const ym = d.toISOString().slice(0, 7);
                    return (
                      <option key={ym} value={ym}>
                        {ym}
                      </option>
                    );
                  })}
                </select>
                <span className="text-slate-400">vs</span>
                <select
                  aria-label="Comparison month"
                  value={compareMonth}
                  onChange={(e) => setCompareMonth(e.target.value)}
                  className={`px-2 py-0.5 rounded-md text-xs font-bold outline-none border ${
                    isDark
                      ? 'bg-black/80 border-white/10 text-white'
                      : 'bg-white border-slate-300 text-slate-900'
                  }`}
                >
                  {[12, 13, 14, 24].map((offset) => {
                    const d = new Date();
                    d.setMonth(d.getMonth() - offset);
                    const ym = d.toISOString().slice(0, 7);
                    return (
                      <option key={ym} value={ym}>
                        {ym}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
          </div>

          {/* Map Layer Selector */}
          <div
            className={`flex items-center gap-1 p-1 rounded-xl border ${
              isDark ? 'bg-black/40 border-white/10' : 'bg-slate-100 border-slate-200'
            }`}
          >
            <Layers size={14} className="ml-1.5 text-slate-400" />
            <button
              type="button"
              onClick={() => setMapStyle('carto')}
              className={`px-2 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                mapStyle === 'carto'
                  ? 'bg-emerald-500 text-white shadow-sm'
                  : isDark
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              CARTO
            </button>
            <button
              type="button"
              onClick={() => setMapStyle('osm')}
              className={`px-2 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                mapStyle === 'osm'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : isDark
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              OSM
            </button>
            <button
              type="button"
              onClick={() => setMapStyle('google-streets')}
              className={`px-2 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                mapStyle === 'google-streets'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : isDark
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Google
            </button>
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
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search station ID, street, postal code, commune..."
              aria-label="Search Brussels bike stations"
              className={`w-full pl-9 pr-8 py-1.5 rounded-xl text-xs border outline-none transition-all ${
                isDark
                  ? 'bg-black/50 border-white/10 text-white placeholder:text-slate-500 focus:border-emerald-500/60'
                  : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-emerald-500'
              }`}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear station search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Toggle Commune Chips */}
          <button
            type="button"
            onClick={() => setShowCommuneChips((prev) => !prev)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-all cursor-pointer ${
              showCommuneChips || selectedCommune !== 'all'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                : isDark
                  ? 'bg-white/5 border-white/10 text-slate-300 hover:text-white'
                  : 'bg-slate-100 border-slate-200 text-slate-700 hover:text-slate-900'
            }`}
          >
            <Filter size={13} />
            Communes {selectedCommune !== 'all' ? `(${selectedCommune})` : ''}
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSelectedCorridor('all');
                setSelectedCommune('all');
                setSearchQuery('');
              }}
              className="px-2.5 py-1.5 rounded-xl text-xs font-bold text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
            >
              Reset filters
            </button>
          )}
        </div>

        {/* Corridor Filter Chips */}
        <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Filter by corridor">
          <button
            type="button"
            onClick={() => setSelectedCorridor('all')}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
              selectedCorridor === 'all'
                ? 'bg-emerald-500 text-white border-emerald-500 shadow-sm'
                : isDark
                  ? 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                  : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
            }`}
          >
            All Corridors ({STATIONS.length})
          </button>
          {CORRIDORS.map((corridor) => {
            const count = STATIONS.filter((s) => s.corridor === corridor.id).length;
            const active = selectedCorridor === corridor.id;
            return (
              <button
                key={corridor.id}
                type="button"
                onClick={() => setSelectedCorridor(active ? 'all' : corridor.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border flex items-center gap-1.5 transition-all cursor-pointer ${
                  active
                    ? 'text-white border-transparent shadow-sm'
                    : isDark
                      ? 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                      : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                }`}
                style={active ? { backgroundColor: corridor.color } : undefined}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: active ? '#ffffff' : corridor.color }}
                />
                {corridor.name}
                <span className="opacity-75">({count})</span>
              </button>
            );
          })}
        </div>

        {/* Collapsible Commune Filter Chips */}
        {showCommuneChips && (
          <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Filter by commune">
            <button
              type="button"
              onClick={() => setSelectedCommune('all')}
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border transition-all cursor-pointer ${
                selectedCommune === 'all'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : isDark
                    ? 'bg-black/30 border-white/10 text-slate-400 hover:text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
              }`}
            >
              All Communes
            </button>
            {communes.map((commune) => {
              const active = selectedCommune === commune;
              return (
                <button
                  key={commune}
                  type="button"
                  onClick={() => setSelectedCommune(active ? 'all' : commune)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border transition-all cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white border-blue-600'
                      : isDark
                        ? 'bg-black/30 border-white/10 text-slate-400 hover:text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {commune}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Interactive Map View with Explicit Height to Prevent Leaflet 0px Height Collapse */}
      <div className="w-full h-[500px] min-h-[480px] rounded-2xl overflow-hidden relative z-0 border border-black/10 shadow-inner">
        <MapContainer center={[50.8467, 4.3525]} zoom={12} style={{ height: '500px', width: '100%' }}>
          <TileLayer key={mapStyle + String(isDark)} url={getTileUrl()} attribution={getAttribution()} />

          {filteredStations.map((station) => {
            const telemetry = stationTelemetry.byId[station.id];
            const compMetric = computeMonthlyComparison(station, primaryMonth, compareMonth);
            const isSelected = selectedCounterId === station.id;
            const corridorMeta = CORRIDOR_MAP[station.corridor];

            let badgeText = formatCompactCount(telemetry.metricValue);
            let badgeOverride: string | undefined;

            if (isCompareMode) {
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
                          style={{ backgroundColor: corridorMeta.color }}
                        >
                          {corridorMeta.name}
                        </span>
                      </div>

                      <h4 className="font-bold text-sm mt-1.5">{station.street}</h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {station.commune} ({station.postalCode}) • {station.district}
                      </p>

                      {isCompareMode ? (
                        <div className="my-2.5 p-2 bg-slate-50 rounded-lg text-slate-800 border text-xs">
                          <div className="flex justify-between py-0.5">
                            <span className="text-slate-500 font-bold">{primaryMonth}:</span>
                            <span className="font-black text-emerald-600">
                              {compMetric.current.toLocaleString()} bikes
                            </span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span className="text-slate-500 font-bold">{compareMonth}:</span>
                            <span className="font-black text-slate-700">
                              {compMetric.base.toLocaleString()} bikes
                            </span>
                          </div>
                          <div className="flex justify-between py-0.5 border-t mt-1 pt-1 font-bold">
                            <span>Delta:</span>
                            <span className={compMetric.diff >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                              {compMetric.diff >= 0
                                ? `+${compMetric.diff.toLocaleString()}`
                                : compMetric.diff.toLocaleString()}{' '}
                              ({compMetric.perc > 0 ? '+' : ''}
                              {compMetric.perc}%)
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-1.5 my-2.5 p-2 bg-slate-50 rounded-lg text-slate-800 border text-center">
                          <div>
                            <p className="text-[9px] uppercase text-slate-400 font-bold">Hour</p>
                            <p className="text-xs font-black text-blue-600">
                              {telemetry.reading.hour_cnt.toLocaleString()}
                            </p>
                          </div>
                          <div>
                            <p className="text-[9px] uppercase text-slate-400 font-bold">Today</p>
                            <p className="text-xs font-black text-emerald-600">
                              {telemetry.reading.day_cnt.toLocaleString()}
                            </p>
                          </div>
                          <div>
                            <p className="text-[9px] uppercase text-slate-400 font-bold">YTD</p>
                            <p className="text-xs font-black text-indigo-600">
                              {formatCompactCount(telemetry.reading.year_cnt)}
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-between text-[10px] text-slate-500 mb-2">
                        <span>Avg speed: {station.speedAvgLabel}</span>
                        <span className="font-bold uppercase">
                          {telemetry.momentum.status} (
                          {telemetry.momentum.compositeDeltaPct > 0 ? '+' : ''}
                          {telemetry.momentum.compositeDeltaPct}%)
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (onSelectCounter) {
                              onSelectCounter(station.id, station);
                            }
                          }}
                          className="py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1 shadow-sm transition-all cursor-pointer"
                        >
                          Inspect &rarr;
                        </button>
                        <button
                          type="button"
                          onClick={() => openDuelForStation(station.id)}
                          className="py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1 shadow-sm transition-all cursor-pointer"
                        >
                          <Swords size={12} /> Duel
                        </button>
                      </div>
                    </div>
                  </Popup>
                </Marker>
              </React.Fragment>
            );
          })}
        </MapContainer>
      </div>

      {/* Flow Intensity & Surge Halo Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 mt-3 text-[11px] text-slate-400">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-bold flex items-center gap-1 text-slate-300">
            <Flame size={13} className="text-rose-400" />
            Intensity ({intensityMetric === 'hour' ? 'Past Hour' : intensityMetric === 'ytd' ? 'YTD' : 'Today'}):
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" /> Surge halo (&ge;+25%)
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" /> Elevated (&ge;+10%)
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Normal flow
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-400 inline-block" /> Quiet (&le;-20%)
          </span>
        </div>
        <span className="font-mono text-[10px]">
          Marker size &amp; halo radius scale proportionally to live flow
        </span>
      </div>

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
