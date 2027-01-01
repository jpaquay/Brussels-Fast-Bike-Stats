import type { CorridorId, CorridorMeta, StationCoordinates, StationMetadata } from '../types';

export interface GeoBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/** Geographic bounding box covering the Brussels-Capital Region. */
export const BRUSSELS_BOUNDS: Readonly<GeoBounds> = Object.freeze({
  minLat: 50.75,
  maxLat: 50.95,
  minLng: 4.25,
  maxLng: 4.5
});

/** Default central Brussels fallback coordinate (Grand-Place / Inner Ring). */
export const BRUSSELS_CENTER: Readonly<StationCoordinates> = Object.freeze({
  lat: 50.8467,
  lng: 4.3525
});

const EARTH_RADIUS_KM = 6371;

export const CORRIDORS: readonly CorridorMeta[] = Object.freeze([
  Object.freeze({
    id: 'eu-quarter' as const,
    name: 'European Quarter',
    description: 'Rue de la Loi, Schuman, and Jourdan commuter spine',
    color: '#2563eb'
  }),
  Object.freeze({
    id: 'canal-axis' as const,
    name: 'Canal Axis',
    description: 'North-south expressway along the Brussels-Charleroi Canal',
    color: '#0891b2'
  }),
  Object.freeze({
    id: 'pentagon' as const,
    name: 'Pentagon & Inner Ring',
    description: 'Small Ring cycle highway, Gare du Midi, and north-west inner connectors',
    color: '#7c3aed'
  }),
  Object.freeze({
    id: 'sonian-forest' as const,
    name: 'Sonian Forest & South Greenbelt',
    description: 'Bois de la Cambre, Auderghem, and Forest southern green corridors',
    color: '#059669'
  }),
  Object.freeze({
    id: 'ixelles-ulb' as const,
    name: 'Ixelles & ULB / VUB',
    description: 'University campus axis and Boulevard Général Jacques ring',
    color: '#d97706'
  }),
  Object.freeze({
    id: 'woluwe-east' as const,
    name: 'Woluwe & East',
    description: 'Tervueren, Woluwe-Saint-Lambert, and Evere / NATO eastern arterials',
    color: '#dc2626'
  })
]);

export const CORRIDOR_MAP: Record<CorridorId, CorridorMeta> = Object.freeze(
  CORRIDORS.reduce(
    (acc, corridor) => {
      acc[corridor.id] = corridor;
      return acc;
    },
    Object.create(null) as Record<CorridorId, CorridorMeta>
  )
);

/**
 * Single source of truth for all 18 Brussels Mobility bicycle counting totems.
 * Cross-checked against `src/data/counterPhotos.ts` and `src/App.tsx`.
 */
export const STATIONS: readonly StationMetadata[] = [
  {
    id: 'CB1101',
    shortLabel: 'CB1101 — Avenue des Arts, 1000',
    street: 'Avenue des Arts 26',
    caption: 'Avenue des Arts 26 (Inner Ring Cycle Highway)',
    photo: '/images/counters/CB1101.webp',
    postalCode: '1000',
    commune: 'Brussels-City',
    district: 'Brussels-City',
    corridor: 'pentagon',
    coordinates: { lat: 50.8467, lng: 4.3685 },
    avgSpeedKmh: 18.4,
    speedAvgLabel: '18.4 km/h',
    peakHourBikes: 540,
    peakHourTime: '08:30 AM',
    peakHourLabel: '540 bikes/h (08:30 AM)',
    peakDayBikes: 4890,
    peakDayLabel: '4,890 bikes'
  },
  {
    id: 'CB1142',
    shortLabel: 'CB1142 — Rue de la Loi, 1000',
    street: 'Rue de la Loi 130',
    caption: 'Rue de la Loi 130 (European Quarter Track)',
    photo: '/images/counters/CB1142.webp',
    postalCode: '1000',
    commune: 'Brussels-City',
    district: 'European Quarter',
    corridor: 'eu-quarter',
    coordinates: { lat: 50.8436, lng: 4.3792 },
    avgSpeedKmh: 19.2,
    speedAvgLabel: '19.2 km/h',
    peakHourBikes: 610,
    peakHourTime: '08:45 AM',
    peakHourLabel: '610 bikes/h (08:45 AM)',
    peakDayBikes: 5210,
    peakDayLabel: '5,210 bikes'
  },
  {
    id: 'CB1143',
    shortLabel: 'CB1143 — Rue de la Loi, 1000',
    street: 'Rue de la Loi 145',
    caption: 'Rue de la Loi 145 (Schuman Direction)',
    photo: '/images/counters/CB1143.webp',
    postalCode: '1000',
    commune: 'Brussels-City',
    district: 'Schuman',
    corridor: 'eu-quarter',
    coordinates: { lat: 50.843, lng: 4.382 },
    avgSpeedKmh: 17.8,
    speedAvgLabel: '17.8 km/h',
    peakHourBikes: 490,
    peakHourTime: '05:30 PM',
    peakHourLabel: '490 bikes/h (05:30 PM)',
    peakDayBikes: 4450,
    peakDayLabel: '4,450 bikes'
  },
  {
    id: 'CB2105',
    shortLabel: 'CB2105 — Boulevard Poincaré, 1070',
    street: 'Boulevard Poincaré 75',
    caption: 'Boulevard Poincaré 75 (Gare du Midi Link)',
    photo: '/images/counters/CB2105.webp',
    postalCode: '1070',
    commune: 'Anderlecht',
    district: 'Anderlecht / Midi',
    corridor: 'pentagon',
    coordinates: { lat: 50.8402, lng: 4.3361 },
    avgSpeedKmh: 16.5,
    speedAvgLabel: '16.5 km/h',
    peakHourBikes: 430,
    peakHourTime: '05:15 PM',
    peakHourLabel: '430 bikes/h (05:15 PM)',
    peakDayBikes: 3920,
    peakDayLabel: '3,920 bikes'
  },
  {
    id: 'CAT17',
    shortLabel: 'CAT17 — Quai de Veeweyde, 1070',
    street: 'Quai de Veeweyde 11',
    caption: 'Quai de Veeweyde 11 (Canal Cycle Express)',
    photo: '/images/counters/CAT17.webp',
    postalCode: '1070',
    commune: 'Anderlecht',
    district: 'Anderlecht Canal',
    corridor: 'canal-axis',
    coordinates: { lat: 50.832, lng: 4.305 },
    avgSpeedKmh: 21.3,
    speedAvgLabel: '21.3 km/h',
    peakHourBikes: 380,
    peakHourTime: '06:00 PM',
    peakHourLabel: '380 bikes/h (06:00 PM)',
    peakDayBikes: 3150,
    peakDayLabel: '3,150 bikes'
  },
  {
    id: 'CB02411',
    shortLabel: 'CB02411 — Chaussée de Vilvorde, 1020',
    street: 'Chaussée de Vilvorde',
    caption: 'Chaussée de Vilvorde (North Industrial Track)',
    photo: '/images/counters/CB02411.webp',
    postalCode: '1020',
    commune: 'Laeken',
    district: 'Laeken / North',
    corridor: 'canal-axis',
    coordinates: { lat: 50.887, lng: 4.371 },
    avgSpeedKmh: 22.1,
    speedAvgLabel: '22.1 km/h',
    peakHourBikes: 310,
    peakHourTime: '07:45 AM',
    peakHourLabel: '310 bikes/h (07:45 AM)',
    peakDayBikes: 2680,
    peakDayLabel: '2,680 bikes'
  },
  {
    id: 'CB1599',
    shortLabel: 'CB1599 — Av. F. Roosevelt, 1050',
    street: 'Avenue Franklin Roosevelt 48',
    caption: 'Avenue Franklin Roosevelt 48 (ULB Campus)',
    photo: '/images/counters/CB1599.webp',
    postalCode: '1050',
    commune: 'Ixelles',
    district: 'Ixelles Campus',
    corridor: 'ixelles-ulb',
    coordinates: { lat: 50.812, lng: 4.381 },
    avgSpeedKmh: 18.9,
    speedAvgLabel: '18.9 km/h',
    peakHourBikes: 410,
    peakHourTime: '09:00 AM',
    peakHourLabel: '410 bikes/h (09:00 AM)',
    peakDayBikes: 3450,
    peakDayLabel: '3,450 bikes'
  },
  {
    id: 'CB1699',
    shortLabel: 'CB1699 — Av. F. Roosevelt, 1050',
    street: 'Avenue Franklin Roosevelt 19',
    caption: 'Avenue Franklin Roosevelt 19 (Bois de la Cambre)',
    photo: '/images/counters/CB1699.webp',
    postalCode: '1050',
    commune: 'Ixelles',
    district: 'Bois de la Cambre',
    corridor: 'sonian-forest',
    coordinates: { lat: 50.816, lng: 4.375 },
    avgSpeedKmh: 19.7,
    speedAvgLabel: '19.7 km/h',
    peakHourBikes: 460,
    peakHourTime: '05:45 PM',
    peakHourLabel: '460 bikes/h (05:45 PM)',
    peakDayBikes: 3890,
    peakDayLabel: '3,890 bikes'
  },
  {
    id: 'CEE016',
    shortLabel: 'CEE016 — Av. Général Jacques, 1050',
    street: 'Avenue Général Jacques 210',
    caption: 'Avenue Général Jacques 210 (Ixelles Ring)',
    photo: '/images/counters/CEE016.webp',
    postalCode: '1050',
    commune: 'Ixelles',
    district: 'Ixelles Ring',
    corridor: 'ixelles-ulb',
    coordinates: { lat: 50.824, lng: 4.385 },
    avgSpeedKmh: 17.4,
    speedAvgLabel: '17.4 km/h',
    peakHourBikes: 520,
    peakHourTime: '08:30 AM',
    peakHourLabel: '520 bikes/h (08:30 AM)',
    peakDayBikes: 4100,
    peakDayLabel: '4,100 bikes'
  },
  {
    id: 'CEK049',
    shortLabel: 'CEK049 — Bd Général Jacques, 1050',
    street: 'Boulevard Général Jacques VUB',
    caption: 'Boulevard Général Jacques VUB (Etterbeek Hub)',
    photo: '/images/counters/CEK049.webp',
    postalCode: '1050',
    commune: 'Ixelles',
    district: 'VUB / Etterbeek',
    corridor: 'ixelles-ulb',
    coordinates: { lat: 50.821, lng: 4.391 },
    avgSpeedKmh: 18.1,
    speedAvgLabel: '18.1 km/h',
    peakHourBikes: 580,
    peakHourTime: '08:50 AM',
    peakHourLabel: '580 bikes/h (08:50 AM)',
    peakDayBikes: 4620,
    peakDayLabel: '4,620 bikes'
  },
  {
    id: 'CEK18',
    shortLabel: 'CEK18 — Avenue de Tervueren, 1040',
    street: 'Avenue de Tervueren 28',
    caption: 'Avenue de Tervueren 28 (Cinquantenaire)',
    photo: '/images/counters/CEK18.webp',
    postalCode: '1040',
    commune: 'Etterbeek',
    district: 'Etterbeek',
    corridor: 'woluwe-east',
    coordinates: { lat: 50.84, lng: 4.398 },
    avgSpeedKmh: 20.4,
    speedAvgLabel: '20.4 km/h',
    peakHourBikes: 490,
    peakHourTime: '06:10 PM',
    peakHourLabel: '490 bikes/h (06:10 PM)',
    peakDayBikes: 4050,
    peakDayLabel: '4,050 bikes'
  },
  {
    id: 'CEK31',
    shortLabel: 'CEK31 — Avenue des Nerviens, 1040',
    street: 'Avenue des Nerviens 135',
    caption: 'Avenue des Nerviens 135 (Jourdan Link)',
    photo: '/images/counters/CEK31.webp',
    postalCode: '1040',
    commune: 'Etterbeek',
    district: 'Etterbeek / EU',
    corridor: 'eu-quarter',
    coordinates: { lat: 50.838, lng: 4.388 },
    avgSpeedKmh: 17.9,
    speedAvgLabel: '17.9 km/h',
    peakHourBikes: 390,
    peakHourTime: '08:40 AM',
    peakHourLabel: '390 bikes/h (08:40 AM)',
    peakDayBikes: 3320,
    peakDayLabel: '3,320 bikes'
  },
  {
    id: 'CEV011',
    shortLabel: 'CEV011 — Avenue Léopold III, 1140',
    street: 'Avenue Léopold III',
    caption: 'Avenue Léopold III (NATO Highway)',
    photo: '/images/counters/CEV011.webp',
    postalCode: '1140',
    commune: 'Evere',
    district: 'Evere / NATO',
    corridor: 'woluwe-east',
    coordinates: { lat: 50.871, lng: 4.409 },
    avgSpeedKmh: 21.8,
    speedAvgLabel: '21.8 km/h',
    peakHourBikes: 330,
    peakHourTime: '08:15 AM',
    peakHourLabel: '330 bikes/h (08:15 AM)',
    peakDayBikes: 2890,
    peakDayLabel: '2,890 bikes'
  },
  {
    id: 'CJE181',
    shortLabel: "CJE181 — Av. de l'Exposition, 1090",
    street: "Avenue de l'Exposition",
    caption: "Avenue de l'Exposition (Jette Highway)",
    photo: '/images/counters/CJE181.webp',
    postalCode: '1090',
    commune: 'Jette',
    district: 'Jette',
    corridor: 'pentagon',
    coordinates: { lat: 50.886, lng: 4.329 },
    avgSpeedKmh: 19.1,
    speedAvgLabel: '19.1 km/h',
    peakHourBikes: 290,
    peakHourTime: '05:30 PM',
    peakHourLabel: '290 bikes/h (05:30 PM)',
    peakDayBikes: 2510,
    peakDayLabel: '2,510 bikes'
  },
  {
    id: 'CJM90',
    shortLabel: 'CJM90 — Quai Charbonnages, 1080',
    street: 'Quai des Charbonnages 8',
    caption: 'Quai des Charbonnages 8 (Molenbeek Canal)',
    photo: '/images/counters/CJM90.webp',
    postalCode: '1080',
    commune: 'Molenbeek-Saint-Jean',
    district: 'Molenbeek',
    corridor: 'canal-axis',
    coordinates: { lat: 50.852, lng: 4.341 },
    avgSpeedKmh: 18.6,
    speedAvgLabel: '18.6 km/h',
    peakHourBikes: 570,
    peakHourTime: '08:35 AM',
    peakHourLabel: '570 bikes/h (08:35 AM)',
    peakDayBikes: 4780,
    peakDayLabel: '4,780 bikes'
  },
  {
    id: 'CLW239',
    shortLabel: 'CLW239 — Bd de la Woluwe, 1200',
    street: 'Boulevard de la Woluwe 34',
    caption: 'Boulevard de la Woluwe 34 (Woluwe Shopping)',
    photo: '/images/counters/CLW239.webp',
    postalCode: '1200',
    commune: 'Woluwe-Saint-Lambert',
    district: 'Woluwe-Saint-Lambert',
    corridor: 'woluwe-east',
    coordinates: { lat: 50.849, lng: 4.439 },
    avgSpeedKmh: 20.8,
    speedAvgLabel: '20.8 km/h',
    peakHourBikes: 270,
    peakHourTime: '06:00 PM',
    peakHourLabel: '270 bikes/h (06:00 PM)',
    peakDayBikes: 2240,
    peakDayLabel: '2,240 bikes'
  },
  {
    id: 'COM205',
    shortLabel: 'COM205 — Bd du Souverain, 1160',
    street: 'Boulevard du Souverain 213',
    caption: 'Boulevard du Souverain 213 (Sonian Forest)',
    photo: '/images/counters/COM205.webp',
    postalCode: '1160',
    commune: 'Auderghem',
    district: 'Auderghem',
    corridor: 'sonian-forest',
    coordinates: { lat: 50.814, lng: 4.428 },
    avgSpeedKmh: 21.5,
    speedAvgLabel: '21.5 km/h',
    peakHourBikes: 340,
    peakHourTime: '05:45 PM',
    peakHourLabel: '340 bikes/h (05:45 PM)',
    peakDayBikes: 2950,
    peakDayLabel: '2,950 bikes'
  },
  {
    id: 'CVT387',
    shortLabel: 'CVT387 — Rue de Hal, 1190',
    street: 'Rue de Hal 164',
    caption: 'Rue de Hal 164 (Forest Connector)',
    photo: '/images/counters/CVT387.webp',
    postalCode: '1190',
    commune: 'Forest',
    district: 'Forest',
    corridor: 'sonian-forest',
    coordinates: { lat: 50.801, lng: 4.318 },
    avgSpeedKmh: 17.2,
    speedAvgLabel: '17.2 km/h',
    peakHourBikes: 260,
    peakHourTime: '08:20 AM',
    peakHourLabel: '260 bikes/h (08:20 AM)',
    peakDayBikes: 2180,
    peakDayLabel: '2,180 bikes'
  }
] as const;

for (const station of STATIONS) {
  Object.freeze(station.coordinates);
  Object.freeze(station);
}
Object.freeze(STATIONS);

export const STATION_MAP: Record<string, StationMetadata> = Object.freeze(
  STATIONS.reduce(
    (acc, station) => {
      acc[station.id] = station;
      return acc;
    },
    Object.create(null) as Record<string, StationMetadata>
  )
);

export const VALID_COUNTERS: Set<string> = new Set(STATIONS.map((s) => s.id));

export const SHORT_STATION_LABELS: Record<string, string> = Object.freeze(
  STATIONS.reduce(
    (acc, station) => {
      acc[station.id] = station.shortLabel;
      return acc;
    },
    Object.create(null) as Record<string, string>
  )
);

export const STATION_DAILY_BASELINES: Record<string, number> = Object.freeze(
  STATIONS.reduce(
    (acc, station) => {
      acc[station.id] = station.peakDayBikes;
      return acc;
    },
    Object.create(null) as Record<string, number>
  )
);

export function getStationById(id: string): StationMetadata | undefined {
  if (typeof id !== 'string') return undefined;
  return Object.prototype.hasOwnProperty.call(STATION_MAP, id) ? STATION_MAP[id] : undefined;
}

export function getStationsByCorridor(corridor: CorridorId): StationMetadata[] {
  return STATIONS.filter((station) => station.corridor === corridor);
}

export function isValidCounterId(id: string): boolean {
  return getStationById(id) !== undefined;
}

function hasOwn(obj: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function readValidCoordinate(coords: unknown): StationCoordinates | null {
  if (!coords || typeof coords !== 'object' || Array.isArray(coords)) return null;
  try {
    if (!hasOwn(coords, 'lat') || !hasOwn(coords, 'lng')) return null;
    const { lat, lng } = coords as { lat?: unknown; lng?: unknown };
    if (typeof lat !== 'number' || typeof lng !== 'number') return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat: lat === 0 ? 0 : lat, lng: lng === 0 ? 0 : lng };
  } catch {
    return null;
  }
}

/**
 * Validate a WGS84 coordinate pair, rejecting nullish, NaN, Infinity, or out-of-range values.
 */
export function isValidCoordinate(coords: unknown): coords is StationCoordinates {
  return readValidCoordinate(coords) !== null;
}

/**
 * Return true when `coords` is a valid WGS84 coordinate inside Brussels-Capital Region bounds.
 */
export function isWithinBrusselsBounds(coords: unknown): coords is StationCoordinates {
  const valid = readValidCoordinate(coords);
  if (!valid) return false;
  return (
    valid.lat >= BRUSSELS_BOUNDS.minLat &&
    valid.lat <= BRUSSELS_BOUNDS.maxLat &&
    valid.lng >= BRUSSELS_BOUNDS.minLng &&
    valid.lng <= BRUSSELS_BOUNDS.maxLng
  );
}

/**
 * Compute great-circle Haversine distance (km) between two WGS84 coordinates.
 * Returns `null` if either coordinate is invalid, non-finite, or out of bounds.
 */
export function calculateDistanceKm(
  from: StationCoordinates | null | undefined,
  to: StationCoordinates | null | undefined
): number | null {
  const a = readValidCoordinate(from);
  const b = readValidCoordinate(to);
  if (!a || !b) return null;
  if (a.lat === b.lat && (a.lng === b.lng || Math.abs(b.lng - a.lng) === 360)) return 0;
  if (Math.abs(a.lat) === 90 && a.lat === b.lat) return 0;

  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const clampedH = Math.min(1, Math.max(0, h));
  const c = 2 * Math.atan2(Math.sqrt(clampedH), Math.sqrt(1 - clampedH));
  const km = EARTH_RADIUS_KM * c;
  return Number.isFinite(km) ? km : null;
}

export interface NearestStationResult {
  station: StationMetadata;
  distanceKm: number;
}

const MAX_ARRAY_INDEX = 0xffffffff;
const ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/;

function readValidArrayIndices(arr: readonly unknown[], len: number): number[] {
  const safeLen = Math.min(Math.floor(len), MAX_ARRAY_INDEX);
  if (safeLen <= 0) return [];
  if (safeLen <= 1024) {
    const dense: number[] = [];
    for (let i = 0; i < safeLen; i += 1) {
      dense.push(i);
    }
    return dense;
  }
  let keys: string[];
  try {
    keys = Object.getOwnPropertyNames(arr);
  } catch {
    return [];
  }
  const indices: number[] = [];
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (!ARRAY_INDEX_RE.test(key)) continue;
    const idx = Number(key);
    if (Number.isInteger(idx) && idx >= 0 && idx < safeLen) {
      indices.push(idx);
    }
  }
  return indices;
}

/**
 * Return up to `limit` stations closest to `origin`, sorted by Haversine distance ascending.
 * Safely returns `[]` for invalid origins, empty datasets, stations with invalid coords, or non-positive limits.
 */
export function findNearestStations(
  origin: StationCoordinates | null | undefined,
  stations: readonly StationMetadata[] = STATIONS,
  limit = 5
): NearestStationResult[] {
  const safeOrigin = readValidCoordinate(origin);
  if (!safeOrigin || !Array.isArray(stations)) {
    return [];
  }
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) {
    return [];
  }
  const safeLimit = Math.floor(limit);
  if (safeLimit <= 0) return [];

  let len: number;
  try {
    len = stations.length;
  } catch {
    return [];
  }
  if (typeof len !== 'number' || !Number.isFinite(len) || len <= 0) return [];

  const indices = readValidArrayIndices(stations, len);
  const results: Array<{
    id: string;
    station: StationMetadata;
    rawDistanceKm: number;
    distanceKm: number;
  }> = [];
  for (let j = 0; j < indices.length; j += 1) {
    const i = indices[j];
    let station: StationMetadata | undefined;
    let stationId: unknown;
    let rawCoords: unknown;
    try {
      if (!hasOwn(stations, i)) continue;
      station = stations[i];
      if (!station || typeof station !== 'object') continue;
      if (!hasOwn(station, 'id') || !hasOwn(station, 'coordinates')) continue;
      stationId = station.id;
      if (typeof stationId !== 'string') continue;
      rawCoords = station.coordinates;
    } catch {
      continue;
    }
    const coords = readValidCoordinate(rawCoords);
    if (!coords) continue;
    const dist = calculateDistanceKm(safeOrigin, coords);
    if (dist === null) continue;
    const rounded = Math.round(dist * 1000) / 1000;
    results.push({
      id: stationId,
      station,
      rawDistanceKm: dist,
      distanceKm: rounded === 0 ? 0 : rounded
    });
  }

  results.sort((a, b) => {
    if (a.rawDistanceKm !== b.rawDistanceKm) return a.rawDistanceKm - b.rawDistanceKm;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });

  return results.slice(0, safeLimit).map(({ station, distanceKm }) => ({ station, distanceKm }));
}

/**
 * Compute the bounding box across all stations with valid WGS84 coordinates.
 * Returns `null` when the dataset is empty or contains no valid coordinates.
 */
export function getStationBounds(
  stations: readonly StationMetadata[] = STATIONS
): GeoBounds | null {
  if (!Array.isArray(stations)) return null;

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let found = false;

  let len: number;
  try {
    len = stations.length;
  } catch {
    return null;
  }
  if (typeof len !== 'number' || !Number.isFinite(len) || len <= 0) return null;

  const indices = readValidArrayIndices(stations, len);
  for (let j = 0; j < indices.length; j += 1) {
    const i = indices[j];
    let station: StationMetadata | undefined;
    let rawCoords: unknown;
    try {
      if (!hasOwn(stations, i)) continue;
      station = stations[i];
      if (!station || typeof station !== 'object') continue;
      if (!hasOwn(station, 'coordinates')) continue;
      rawCoords = station.coordinates;
    } catch {
      continue;
    }
    const coords = readValidCoordinate(rawCoords);
    if (!coords) continue;
    if (coords.lat < minLat) minLat = coords.lat;
    if (coords.lat > maxLat) maxLat = coords.lat;
    if (coords.lng < minLng) minLng = coords.lng;
    if (coords.lng > maxLng) maxLng = coords.lng;
    found = true;
  }

  return found ? { minLat, maxLat, minLng, maxLng } : null;
}
