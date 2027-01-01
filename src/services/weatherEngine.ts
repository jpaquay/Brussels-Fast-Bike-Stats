/**
 * Brussels Smart Rideability Weather Engine
 *
 * Enhances Open-Meteo (50.8503, 4.3517) with current + 24h hourly forecast,
 * 10-minute Stale-While-Revalidate (SWR) caching, deterministic offline fallback,
 * Brussels Rideability Score (0-100), Best 2-Hour Ride Window Today, and
 * actionable cyclist gear tips.
 */

export type RideabilityTier = "Optimal" | "Good" | "Breezy/Damp" | "Challenging";

export type WeatherDataSource = "live" | "cache" | "stale-cache" | "fallback";

export interface RideabilityInput {
  temperature: number;
  precipitation: number;
  precipitationProbability?: number;
  windSpeed: number;
  windGusts?: number;
  weatherCode?: number;
  isDay?: boolean;
}

export interface HourlyForecastPoint {
  time: string;
  temperature: number;
  precipitationProbability: number;
  precipitation: number;
  windSpeed: number;
  windGusts: number;
  weatherCode: number;
  isDay: boolean;
  rideabilityScore: number;
  rideabilityTier: RideabilityTier;
}

export interface BestRideWindow {
  startTime: string;
  endTime: string;
  startLabel: string;
  endLabel: string;
  score: number;
  tier: RideabilityTier;
  avgTemperature: number;
  maxPrecipitationProbability: number;
  maxWindGusts: number;
  summary: string;
}

export interface BrusselsWeatherReport {
  city: string;
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  windSpeed: number;
  windGusts: number;
  rain: number;
  precipitation: number;
  cloudCover: number;
  weatherCode: number;
  isDay: boolean;
  condition: string;
  impactPct: string;
  rideabilityScore: number;
  rideabilityTier: RideabilityTier;
  bestRideWindow: BestRideWindow | null;
  gearTips: string[];
  hourly: HourlyForecastPoint[];
  updatedAt: string;
  source: WeatherDataSource;
  stale: boolean;
}

export interface WeatherCacheStatus {
  warm: boolean;
  stale: boolean;
  ageSeconds: number | null;
  source: WeatherDataSource | "cold";
}

export interface WeatherEngineOptions {
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  forceRefresh?: boolean;
}

export const BRUSSELS_LAT = 50.8503;
export const BRUSSELS_LNG = 4.3517;
export const WEATHER_CACHE_TTL_MS = 10 * 60_000; // 10-minute SWR cache
export const WEATHER_FETCH_TIMEOUT_MS = 8_000;
const TEMP_MIN_C = -45;
const TEMP_MAX_C = 55;
const WIND_MAX_KMH = 250;
const PRECIP_MAX_MM = 250;
const WMO_CODE_MIN = 0;
const WMO_CODE_MAX = 99;
const MAX_DATE_MS = 8_640_000_000_000_000;

function isValidDateMs(ms: number): boolean {
  return Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS;
}

export const OPEN_METEO_BRUSSELS_URL =
  `https://api.open-meteo.com/v1/forecast?latitude=${BRUSSELS_LAT}&longitude=${BRUSSELS_LNG}` +
  `&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m` +
  `&hourly=temperature_2m,precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,weather_code,is_day` +
  `&forecast_hours=24&timezone=Europe%2FBrussels`;

// WMO weather code groupings
const THUNDERSTORM_CODES = new Set([95, 96, 99]);
const SNOW_ICE_CODES = new Set([56, 57, 66, 67, 71, 73, 75, 77, 85, 86]);
const FOG_CODES = new Set([45, 48]);
const RAIN_CODES = new Set([51, 53, 55, 61, 63, 65, 80, 81, 82]);

const WEATHER_CLOCK_SKEW_TOLERANCE_MS = 60_000;

let cachedReport: BrusselsWeatherReport | null = null;
let cachedAt = 0;
let inFlightRevalidation: Promise<BrusselsWeatherReport> | null = null;
let cacheGeneration = 0;
let latestFetchSeq = 0;
let latestCommittedFetchSeq = 0;

function cloneWeatherReport(
  report: BrusselsWeatherReport,
  source: WeatherDataSource = report.source,
  stale: boolean = report.stale
): BrusselsWeatherReport {
  return {
    ...report,
    source,
    stale,
    bestRideWindow: report.bestRideWindow ? { ...report.bestRideWindow } : null,
    gearTips: report.gearTips.slice(),
    hourly: report.hourly.map((point) => ({ ...point })),
  };
}

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function toFiniteNumber(value: unknown, fallback: number): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return fallback;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function normalizeWeatherCode(value: unknown, fallback: number): number {
  const n = Math.round(toFiniteNumber(value, fallback));
  if (!Number.isFinite(n) || n < WMO_CODE_MIN || n > WMO_CODE_MAX) {
    return fallback;
  }
  return n === 0 ? 0 : n;
}

const ISO_DATE_TIME_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;

function isValidIsoDateTime(value: string): boolean {
  if (!ISO_DATE_TIME_RE.test(value)) return false;
  const year = parseInt(value.slice(0, 4), 10);
  const month = parseInt(value.slice(5, 7), 10) - 1;
  const day = parseInt(value.slice(8, 10), 10);
  const parsedDate = new Date(Date.UTC(year, month, day));
  if (
    parsedDate.getUTCFullYear() !== year ||
    parsedDate.getUTCMonth() !== month ||
    parsedDate.getUTCDate() !== day
  ) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}

function safeGetProp(obj: unknown, key: string): unknown {
  if (!obj || typeof obj !== "object") return undefined;
  try {
    return (obj as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function arrayAt(value: unknown, index: number): unknown {
  if (!Array.isArray(value)) return undefined;
  try {
    return value[index];
  } catch {
    return undefined;
  }
}

/**
 * Map a 0-100 Rideability Score to its rating tier.
 */
export function getRideabilityTier(score: number): RideabilityTier {
  if (!Number.isFinite(score)) return "Challenging";
  if (score >= 80) return "Optimal";
  if (score >= 60) return "Good";
  if (score >= 40) return "Breezy/Damp";
  return "Challenging";
}

/**
 * Compute the Brussels Rideability Score (0-100) from current or hourly weather metrics.
 */
export function computeRideabilityScore(input: RideabilityInput): {
  score: number;
  tier: RideabilityTier;
} {
  let score = 100;
  const safeInput: Partial<RideabilityInput> =
    input && typeof input === "object" ? input : {};

  const temp = clamp(toFiniteNumber(safeInput.temperature, 18), TEMP_MIN_C, TEMP_MAX_C);
  const precip = clamp(toFiniteNumber(safeInput.precipitation, 0), 0, PRECIP_MAX_MM);
  const precipProb = clamp(toFiniteNumber(safeInput.precipitationProbability, 0), 0, 100);
  const wind = clamp(toFiniteNumber(safeInput.windSpeed, 0), 0, WIND_MAX_KMH);
  const gusts = clamp(Math.max(wind, toFiniteNumber(safeInput.windGusts, wind)), wind, WIND_MAX_KMH);
  const code = normalizeWeatherCode(safeInput.weatherCode, 0);
  const isDay = typeof safeInput.isDay === "boolean" ? safeInput.isDay : true;

  // Temperature comfort curve (ideal: 12°C - 24°C)
  if (temp < 12) {
    let coldPenalty = Math.min(30, (12 - temp) * 2.2);
    if (temp <= 2) coldPenalty += 8; // black ice risk on Brussels cobblestones/bridges
    score -= coldPenalty;
  } else if (temp > 24) {
    let heatPenalty =
      temp <= 28
        ? (temp - 24) * 1.5
        : 6 + (temp - 28) * 3.0;
    if (temp > 35) heatPenalty += 10;
    score -= Math.min(35, heatPenalty);
  }

  // Active precipitation penalty
  if (precip > 5.0) {
    score -= 55;
  } else if (precip > 2.5) {
    score -= 42;
  } else if (precip > 0.5) {
    score -= 28;
  } else if (precip > 0.05) {
    score -= 12;
  }

  // Forecast rain probability penalty when not already actively raining heavily
  if (precip <= 0.2 && precipProb > 40) {
    score -= ((precipProb - 40) / 60) * 18;
  }

  // Sustained wind & crosswind gusts penalty (Brussels Canal & Petite Ceinture)
  if (wind > 15) {
    score -= Math.min(25, (wind - 15) * 0.9);
  }
  if (gusts > 25) {
    score -= Math.min(20, (gusts - 25) * 0.7);
  }

  // Severe WMO weather codes
  if (THUNDERSTORM_CODES.has(code)) {
    score -= 35;
  } else if (SNOW_ICE_CODES.has(code)) {
    score -= 30;
  } else if (FOG_CODES.has(code)) {
    score -= 12;
  }

  // Night visibility adjustment
  if (!isDay) {
    score -= 5;
  }

  const finalScore = Math.round(clamp(score, 0, 100));
  return {
    score: finalScore,
    tier: getRideabilityTier(finalScore),
  };
}

const HAS_TZ_OFFSET_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

const BRUSSELS_PARTS_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Brussels",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatBrusselsIsoParts(ms: number): { iso: string; label: string; hourKey: string } | null {
  if (!isValidDateMs(ms)) return null;
  const parts = BRUSSELS_PARTS_FORMATTER.formatToParts(new Date(ms));
  const map: Record<string, string> = Object.create(null);
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  const y = map.year;
  const m = map.month;
  const d = map.day;
  const h = map.hour === "24" ? "00" : map.hour;
  const min = map.minute;
  if (!y || !m || !d || !h || !min) return null;
  return {
    iso: `${y}-${m}-${d}T${h}:${min}`,
    label: `${h}:${min}`,
    hourKey: `${y}-${m}-${d}T${h}`,
  };
}

function toBrusselsHourKey(isoTime: string): string {
  if (HAS_TZ_OFFSET_RE.test(isoTime)) {
    const parsed = Date.parse(isoTime);
    const brussels = formatBrusselsIsoParts(parsed);
    if (brussels) return brussels.hourKey;
  }
  return isoTime.slice(0, 13).replace(" ", "T");
}

function extractHourLabel(isoTime: string): string {
  if (HAS_TZ_OFFSET_RE.test(isoTime)) {
    const parsed = Date.parse(isoTime);
    const brussels = formatBrusselsIsoParts(parsed);
    if (brussels) return brussels.label;
  }
  const match = /[T ](\d{2}:\d{2})/.exec(isoTime);
  return match ? match[1] : isoTime;
}

function addHoursToIsoLabel(isoTime: string, hoursToAdd: number): { iso: string; label: string } {
  const safeHours = Number.isFinite(hoursToAdd) ? hoursToAdd : 0;
  if (HAS_TZ_OFFSET_RE.test(isoTime)) {
    const parsedMs = Date.parse(isoTime);
    if (Number.isFinite(parsedMs)) {
      const brussels = formatBrusselsIsoParts(parsedMs + safeHours * 3_600_000);
      if (brussels) {
        return { iso: brussels.iso, label: brussels.label };
      }
    }
  }
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/.exec(isoTime);
  if (match) {
    const [, datePart, hhStr, mmStr] = match;
    const baseMs = Date.parse(`${datePart}T${hhStr}:${mmStr}:00Z`);
    const nextMs = baseMs + safeHours * 3_600_000;
    if (isValidDateMs(nextMs)) {
      const next = new Date(nextMs);
      const y = next.getUTCFullYear();
      const m = String(next.getUTCMonth() + 1).padStart(2, "0");
      const d = String(next.getUTCDate()).padStart(2, "0");
      const h = String(next.getUTCHours()).padStart(2, "0");
      const min = String(next.getUTCMinutes()).padStart(2, "0");
      return {
        iso: `${y}-${m}-${d}T${h}:${min}`,
        label: `${h}:${min}`,
      };
    }
  }
  return { iso: isoTime, label: extractHourLabel(isoTime) };
}

/**
 * Find the Best 2-Hour Ride Window (Next 24h) from upcoming hourly forecast points,
 * maximizing rideability while minimizing precipitation and wind gusts.
 */
export function computeBestRideWindow(
  hourly: HourlyForecastPoint[],
  currentTimeIso?: string
): BestRideWindow | null {
  let hourlyLength = 0;
  try {
    if (!Array.isArray(hourly) || hourly.length === 0) {
      return null;
    }
    hourlyLength = hourly.length;
  } catch {
    return null;
  }

  const sanitizedHourly: HourlyForecastPoint[] = [];
  for (let i = 0; i < hourlyLength; i++) {
    let h: unknown;
    try {
      h = hourly[i];
    } catch {
      continue;
    }
    if (!h || typeof h !== "object" || Array.isArray(h)) continue;
    try {
      const point = h as HourlyForecastPoint;
      void point.time;
      void point.rideabilityScore;
      void point.temperature;
      void point.precipitationProbability;
      void point.precipitation;
      void point.windGusts;
      void point.isDay;
      sanitizedHourly.push(point);
    } catch {
      continue;
    }
  }
  if (sanitizedHourly.length === 0) {
    return null;
  }

  let pool = sanitizedHourly;
  const trimmedCurrentTime = typeof currentTimeIso === "string" ? currentTimeIso.trim() : "";
  if (trimmedCurrentTime.length >= 13 && isValidIsoDateTime(trimmedCurrentTime)) {
    const cutoffHour = toBrusselsHourKey(trimmedCurrentTime);
    const upcoming = sanitizedHourly.filter((h) => {
      if (typeof h.time !== "string") return false;
      const t = h.time.trim();
      return t.length >= 13 && isValidIsoDateTime(t) && toBrusselsHourKey(t) >= cutoffHour;
    });
    if (upcoming.length >= 2) {
      pool = upcoming;
    } else if (upcoming.length === 1 && sanitizedHourly.length === 1) {
      pool = upcoming;
    }
  }

  if (pool.length === 1) {
    const h = pool[0];
    const hTime = typeof h.time === "string" ? h.time.trim() : "";
    const hScore = Math.round(clamp(toFiniteNumber(h.rideabilityScore, 0), 0, 100));
    const hTier = getRideabilityTier(hScore);
    const end = addHoursToIsoLabel(hTime, 2);
    return {
      startTime: hTime,
      endTime: end.iso,
      startLabel: extractHourLabel(hTime),
      endLabel: end.label,
      score: hScore,
      tier: hTier,
      avgTemperature: round1(clamp(toFiniteNumber(h.temperature, 18), TEMP_MIN_C, TEMP_MAX_C)),
      maxPrecipitationProbability: Math.round(clamp(toFiniteNumber(h.precipitationProbability, 0), 0, 100)),
      maxWindGusts: round1(clamp(toFiniteNumber(h.windGusts, 0), 0, WIND_MAX_KMH)),
      summary: `${extractHourLabel(hTime)}–${end.label} (${hTier}, ${hScore}/100)`,
    };
  }

  let bestIndex = 0;
  let bestComposite = -Infinity;

  for (let i = 0; i < pool.length - 1; i++) {
    const a = pool[i];
    const b = pool[i + 1];
    const aScore = clamp(toFiniteNumber(a.rideabilityScore, 0), 0, 100);
    const bScore = clamp(toFiniteNumber(b.rideabilityScore, 0), 0, 100);
    const avgScore = (aScore + bScore) / 2;
    const maxPrecipProb = Math.max(
      clamp(toFiniteNumber(a.precipitationProbability, 0), 0, 100),
      clamp(toFiniteNumber(b.precipitationProbability, 0), 0, 100)
    );
    const maxPrecip = Math.max(
      clamp(toFiniteNumber(a.precipitation, 0), 0, PRECIP_MAX_MM),
      clamp(toFiniteNumber(b.precipitation, 0), 0, PRECIP_MAX_MM)
    );
    const maxGusts = Math.max(
      clamp(toFiniteNumber(a.windGusts, 0), 0, WIND_MAX_KMH),
      clamp(toFiniteNumber(b.windGusts, 0), 0, WIND_MAX_KMH)
    );
    const daylightBonus = (a.isDay === true ? 2 : 0) + (b.isDay === true ? 2 : 0);

    // Composite objective favors highest rideability while explicitly penalizing rain & wind gusts
    const composite =
      avgScore +
      daylightBonus -
      maxPrecipProb * 0.25 -
      maxPrecip * 12 -
      Math.max(0, maxGusts - 20) * 0.35;

    if (composite > bestComposite) {
      bestComposite = composite;
      bestIndex = i;
    }
  }

  const first = pool[bestIndex];
  const second = pool[bestIndex + 1];
  const avgScore = Math.round(
    clamp(
      (clamp(toFiniteNumber(first.rideabilityScore, 0), 0, 100) +
        clamp(toFiniteNumber(second.rideabilityScore, 0), 0, 100)) /
        2,
      0,
      100
    )
  );
  const tier = getRideabilityTier(avgScore);
  const firstTime = typeof first.time === "string" ? first.time.trim() : "";
  const secondTime = typeof second.time === "string" ? second.time.trim() : "";
  const startLabel = extractHourLabel(firstTime);
  const end = addHoursToIsoLabel(secondTime, 1);
  const avgTemperature = round1(
    (clamp(toFiniteNumber(first.temperature, 18), TEMP_MIN_C, TEMP_MAX_C) +
      clamp(toFiniteNumber(second.temperature, 18), TEMP_MIN_C, TEMP_MAX_C)) /
      2
  );
  const maxPrecipitationProbability = Math.round(
    Math.max(
      clamp(toFiniteNumber(first.precipitationProbability, 0), 0, 100),
      clamp(toFiniteNumber(second.precipitationProbability, 0), 0, 100)
    )
  );
  const maxWindGusts = round1(
    Math.max(
      clamp(toFiniteNumber(first.windGusts, 0), 0, WIND_MAX_KMH),
      clamp(toFiniteNumber(second.windGusts, 0), 0, WIND_MAX_KMH)
    )
  );

  return {
    startTime: firstTime,
    endTime: end.iso,
    startLabel,
    endLabel: end.label,
    score: avgScore,
    tier,
    avgTemperature,
    maxPrecipitationProbability,
    maxWindGusts,
    summary: `${startLabel}–${end.label} (${tier}, ${avgScore}/100, ${avgTemperature}°C, ${maxPrecipitationProbability}% rain chance, gusts ${maxWindGusts} km/h)`,
  };
}

/**
 * Derive actionable Brussels cyclist gear tips from current conditions and near-term forecast.
 */
export function computeCyclistGearTips(
  current: {
    temperature: number;
    apparentTemperature: number;
    rain: number;
    precipitation: number;
    windSpeed: number;
    windGusts: number;
    cloudCover: number;
    weatherCode: number;
    isDay: boolean;
  },
  hourly: HourlyForecastPoint[]
): string[] {
  const tips: string[] = [];
  const safeCur = current && typeof current === "object" ? current : ({} as Partial<typeof current>);
  const curTemp = clamp(toFiniteNumber(safeCur.temperature, 18), TEMP_MIN_C, TEMP_MAX_C);
  const curApparentTemp = clamp(toFiniteNumber(safeCur.apparentTemperature, curTemp), TEMP_MIN_C, TEMP_MAX_C);
  const curRain = clamp(toFiniteNumber(safeCur.rain, 0), 0, PRECIP_MAX_MM);
  const curPrecip = clamp(Math.max(curRain, toFiniteNumber(safeCur.precipitation, 0)), curRain, PRECIP_MAX_MM);
  const curWindSpeed = clamp(toFiniteNumber(safeCur.windSpeed, 0), 0, WIND_MAX_KMH);
  const curWindGusts = clamp(Math.max(curWindSpeed, toFiniteNumber(safeCur.windGusts, curWindSpeed)), curWindSpeed, WIND_MAX_KMH);
  const curCloudCover = clamp(toFiniteNumber(safeCur.cloudCover, 0), 0, 100);
  const curWeatherCode = normalizeWeatherCode(safeCur.weatherCode, 0);
  const curIsDay = typeof safeCur.isDay === "boolean" ? safeCur.isDay : true;

  const next6h: HourlyForecastPoint[] = [];
  if (Array.isArray(hourly)) {
    let limit = 0;
    try {
      limit = Math.min(6, hourly.length);
    } catch {
      limit = 0;
    }
    for (let i = 0; i < limit; i++) {
      let item: unknown;
      try {
        item = hourly[i];
      } catch {
        continue;
      }
      if (item && typeof item === "object") {
        next6h.push(item as HourlyForecastPoint);
      }
    }
  }
  const maxNext6hPrecipProb = next6h.reduce(
    (max, h) =>
      Math.max(max, clamp(toFiniteNumber(safeGetProp(h, "precipitationProbability"), 0), 0, 100)),
    0
  );
  const maxNext6hGusts = next6h.reduce(
    (max, h) =>
      Math.max(max, clamp(toFiniteNumber(safeGetProp(h, "windGusts"), 0), 0, WIND_MAX_KMH)),
    curWindGusts
  );

  // 1. Rain shell & wet-surface protection
  if (
    curRain > 0.1 ||
    curPrecip > 0.1 ||
    RAIN_CODES.has(curWeatherCode) ||
    maxNext6hPrecipProb >= 40
  ) {
    tips.push(
      "Pack a waterproof rain shell & mudguards — wet cobbles and tram tracks around Brussels require extra braking distance."
    );
  }

  // 2. Lights & visibility
  if (
    !curIsDay ||
    curCloudCover >= 75 ||
    FOG_CODES.has(curWeatherCode) ||
    SNOW_ICE_CODES.has(curWeatherCode) ||
    curRain > 0.2 ||
    curPrecip > 0.2
  ) {
    tips.push(
      "Switch on front and rear bike lights — low visibility along tunnels, underpasses, and evening commuter corridors."
    );
  }

  // 3. Canal & Petite Ceinture crosswind advisory
  if (curWindSpeed >= 20 || curWindGusts >= 35 || maxNext6hGusts >= 40) {
    tips.push(
      `Canal crosswind advisory (gusts up to ${Math.round(Math.max(curWindGusts, maxNext6hGusts))} km/h) — keep a firm grip on exposed Canal quays and Petite Ceinture bridges.`
    );
  }

  // 4. Hydration >28°C
  if (curTemp > 28 || curApparentTemp > 28) {
    tips.push(
      "Heat & hydration alert (>28°C) — carry extra water, apply sunscreen, and favor shaded routes like Avenue Louise or Bois de la Cambre."
    );
  }

  // 5. Cold weather layering
  if (curTemp < 10) {
    tips.push(
      "Wear windproof gloves and a thermal base layer — brisk air chills hands quickly on faster descents."
    );
  }

  if (tips.length === 0) {
    tips.push(
      "Optimal Brussels cycling kit — standard commuter gear and sunglasses are ideal for today's ride."
    );
  }

  return tips;
}

function deriveConditionAndImpact(
  temp: number,
  rain: number,
  windGusts: number,
  weatherCode: number,
  cloudCover = 0,
  isDay = true
): { condition: string; impactPct: string } {
  if (THUNDERSTORM_CODES.has(weatherCode)) {
    return { condition: "Thunderstorm Warning", impactPct: "-35%" };
  }
  if (SNOW_ICE_CODES.has(weatherCode)) {
    return { condition: "Snow / Icy Tracks", impactPct: "-30%" };
  }
  if (rain > 0.5) {
    return { condition: "Rainy / Wet Tracks", impactPct: "-18%" };
  }
  if (windGusts >= 45) {
    return { condition: "Strong Crosswinds", impactPct: "-12%" };
  }
  if (FOG_CODES.has(weatherCode)) {
    return { condition: "Foggy / Low Visibility", impactPct: "-12%" };
  }
  if (RAIN_CODES.has(weatherCode) || rain > 0.05) {
    return { condition: "Light Rain / Drizzle", impactPct: "-10%" };
  }
  if (temp > 37) {
    return { condition: "Extreme Heatwave (>37°C)", impactPct: "-15%" };
  }
  if (temp > 28) {
    return { condition: "Hot & Clear Sky", impactPct: "+32%" };
  }
  if (temp < 10) {
    return cloudCover >= 80 || weatherCode === 3
      ? { condition: "Chilly & Overcast", impactPct: "-8%" }
      : { condition: "Chilly & Dry", impactPct: "-5%" };
  }
  if (windGusts >= 35) {
    return cloudCover >= 80 || weatherCode === 3
      ? { condition: "Breezy & Overcast", impactPct: "-6%" }
      : { condition: "Breezy", impactPct: "-4%" };
  }
  if (cloudCover >= 85 || weatherCode === 3) {
    return { condition: "Overcast", impactPct: "+6%" };
  }
  if (cloudCover >= 45 || weatherCode === 2) {
    return { condition: "Partly Cloudy", impactPct: "+16%" };
  }
  if (!isDay) {
    return { condition: "Clear Night", impactPct: "+10%" };
  }
  return { condition: "Sunny & Clear", impactPct: "+24%" };
}

/**
 * Parse raw Open-Meteo JSON response into a structured BrusselsWeatherReport.
 */
export function parseOpenMeteoResponse(
  raw: any,
  source: WeatherDataSource = "live",
  stale = false
): BrusselsWeatherReport {
  const rawCur = safeGetProp(raw, "current");
  const cur: Record<string, unknown> =
    rawCur && typeof rawCur === "object" && !Array.isArray(rawCur)
      ? (rawCur as Record<string, unknown>)
      : {};
  const temp = round1(clamp(toFiniteNumber(safeGetProp(cur, "temperature_2m"), 18.5), TEMP_MIN_C, TEMP_MAX_C));
  const apparentTemperature = round1(clamp(toFiniteNumber(safeGetProp(cur, "apparent_temperature"), temp), TEMP_MIN_C, TEMP_MAX_C));
  const humidity = Math.round(clamp(toFiniteNumber(safeGetProp(cur, "relative_humidity_2m"), 55), 0, 100));
  const windSpeed = round1(clamp(toFiniteNumber(safeGetProp(cur, "wind_speed_10m"), 11.0), 0, WIND_MAX_KMH));
  const windGusts = round1(
    clamp(Math.max(windSpeed, toFiniteNumber(safeGetProp(cur, "wind_gusts_10m"), windSpeed * 1.35)), windSpeed, WIND_MAX_KMH)
  );
  const rain = round1(clamp(toFiniteNumber(safeGetProp(cur, "rain"), 0.0), 0, PRECIP_MAX_MM));
  const precipitation = round1(
    clamp(Math.max(rain, toFiniteNumber(safeGetProp(cur, "precipitation"), rain)), rain, PRECIP_MAX_MM)
  );
  const cloudCover = Math.round(clamp(toFiniteNumber(safeGetProp(cur, "cloud_cover"), 25), 0, 100));
  const weatherCode = normalizeWeatherCode(safeGetProp(cur, "weather_code"), 1);
  const rawIsDay = safeGetProp(cur, "is_day");
  const isDay =
    rawIsDay === undefined || rawIsDay === null
      ? true
      : Boolean(rawIsDay === 1 || rawIsDay === true);

  const rawHourlyObj = safeGetProp(raw, "hourly");
  const hourlyRaw: Record<string, unknown> =
    rawHourlyObj && typeof rawHourlyObj === "object" && !Array.isArray(rawHourlyObj)
      ? (rawHourlyObj as Record<string, unknown>)
      : {};
  const rawHourlyTime = safeGetProp(hourlyRaw, "time");
  const rawTimes: Array<{ ok: true; value: unknown } | { ok: false }> = [];
  if (Array.isArray(rawHourlyTime)) {
    let limit = 0;
    try {
      limit = Math.min(rawHourlyTime.length, 24);
    } catch {
      limit = 0;
    }
    for (let idx = 0; idx < limit; idx++) {
      try {
        rawTimes.push({ ok: true, value: rawHourlyTime[idx] });
      } catch {
        rawTimes.push({ ok: false });
      }
    }
  }
  const rawHourlyTemps = safeGetProp(hourlyRaw, "temperature_2m");
  const rawHourlyPrecipProb = safeGetProp(hourlyRaw, "precipitation_probability");
  const rawHourlyPrecip = safeGetProp(hourlyRaw, "precipitation");
  const rawHourlyWind = safeGetProp(hourlyRaw, "wind_speed_10m");
  const rawHourlyGusts = safeGetProp(hourlyRaw, "wind_gusts_10m");
  const rawHourlyCodes = safeGetProp(hourlyRaw, "weather_code");
  const rawHourlyIsDay = safeGetProp(hourlyRaw, "is_day");
  const hourly: HourlyForecastPoint[] = [];
  for (let idx = 0; idx < rawTimes.length; idx++) {
    const slot = rawTimes[idx];
    if (!slot.ok) continue;
    const rawTime = slot.value;
    if (typeof rawTime !== "string") continue;
    const time = rawTime.trim();
    if (!time || !isValidIsoDateTime(time)) continue;

    const hTemp = round1(clamp(toFiniteNumber(arrayAt(rawHourlyTemps, idx), temp), TEMP_MIN_C, TEMP_MAX_C));
    const hPrecipProb = Math.round(
      clamp(toFiniteNumber(arrayAt(rawHourlyPrecipProb, idx), 10), 0, 100)
    );
    const hPrecip = round1(clamp(toFiniteNumber(arrayAt(rawHourlyPrecip, idx), 0), 0, PRECIP_MAX_MM));
    const hWind = round1(clamp(toFiniteNumber(arrayAt(rawHourlyWind, idx), windSpeed), 0, WIND_MAX_KMH));
    const hGusts = round1(
      clamp(Math.max(hWind, toFiniteNumber(arrayAt(rawHourlyGusts, idx), hWind * 1.35)), hWind, WIND_MAX_KMH)
    );
    const hCode = normalizeWeatherCode(arrayAt(rawHourlyCodes, idx), weatherCode);
    const hIsDayRaw = arrayAt(rawHourlyIsDay, idx);
    const hIsDay =
      hIsDayRaw === undefined || hIsDayRaw === null
        ? isDay
        : Boolean(hIsDayRaw === 1 || hIsDayRaw === true);

    const { score, tier } = computeRideabilityScore({
      temperature: hTemp,
      precipitation: hPrecip,
      precipitationProbability: hPrecipProb,
      windSpeed: hWind,
      windGusts: hGusts,
      weatherCode: hCode,
      isDay: hIsDay,
    });

    hourly.push({
      time,
      temperature: hTemp,
      precipitationProbability: hPrecipProb,
      precipitation: hPrecip,
      windSpeed: hWind,
      windGusts: hGusts,
      weatherCode: hCode,
      isDay: hIsDay,
      rideabilityScore: score,
      rideabilityTier: tier,
    });
  }

  const currentPrecipProb = hourly[0]?.precipitationProbability ?? (precipitation > 0 ? 80 : 10);
  const { score: rideabilityScore, tier: rideabilityTier } = computeRideabilityScore({
    temperature: temp,
    precipitation,
    precipitationProbability: currentPrecipProb,
    windSpeed,
    windGusts,
    weatherCode,
    isDay,
  });

  const { condition, impactPct } = deriveConditionAndImpact(
    temp,
    precipitation,
    windGusts,
    weatherCode,
    cloudCover,
    isDay
  );
  const rawCurTime = safeGetProp(cur, "time");
  const trimmedTime = typeof rawCurTime === "string" ? rawCurTime.trim() : "";
  const updatedAt =
    trimmedTime && isValidIsoDateTime(trimmedTime)
      ? trimmedTime
      : new Date().toISOString();
  const bestRideWindow = computeBestRideWindow(hourly, updatedAt);
  const gearTips = computeCyclistGearTips(
    {
      temperature: temp,
      apparentTemperature,
      rain,
      precipitation,
      windSpeed,
      windGusts,
      cloudCover,
      weatherCode,
      isDay,
    },
    hourly
  );

  return {
    city: "Brussels, Belgium",
    temperature: temp,
    apparentTemperature,
    humidity,
    windSpeed,
    windGusts,
    rain,
    precipitation,
    cloudCover,
    weatherCode,
    isDay,
    condition,
    impactPct,
    rideabilityScore,
    rideabilityTier,
    bestRideWindow,
    gearTips,
    hourly,
    updatedAt,
    source,
    stale,
  };
}

/**
 * Deterministic offline fallback report when Open-Meteo is unreachable and cache is cold.
 */
export function buildDeterministicFallbackWeather(nowMs: number = Date.now()): BrusselsWeatherReport {
  const safeNowMs = isValidDateMs(nowMs) && isValidDateMs(nowMs + 24 * 3_600_000) ? nowMs : Date.now();
  const baseDate = new Date(safeNowMs);
  baseDate.setUTCMinutes(0, 0, 0);

  const hourly: HourlyForecastPoint[] = [];
  for (let i = 0; i < 24; i++) {
    const slot = new Date(baseDate.getTime() + i * 3_600_000);
    const hourOfDay = slot.getUTCHours();
    const isDay = hourOfDay >= 7 && hourOfDay <= 20;
    // Mild Brussels diurnal curve: ~14°C overnight to ~20°C mid-afternoon
    const temp = round1(16.5 + Math.sin(((hourOfDay - 9) / 24) * 2 * Math.PI) * 3.5);
    const windSpeed = round1(10.0 + (i % 4) * 1.2);
    const windGusts = round1(windSpeed * 1.4);
    const precipitationProbability = 15;
    const precipitation = 0.0;
    const weatherCode = 2; // Partly cloudy

    const { score, tier } = computeRideabilityScore({
      temperature: temp,
      precipitation,
      precipitationProbability,
      windSpeed,
      windGusts,
      weatherCode,
      isDay,
    });

    const y = slot.getUTCFullYear();
    const m = String(slot.getUTCMonth() + 1).padStart(2, "0");
    const d = String(slot.getUTCDate()).padStart(2, "0");
    const h = String(hourOfDay).padStart(2, "0");

    hourly.push({
      time: `${y}-${m}-${d}T${h}:00`,
      temperature: temp,
      precipitationProbability,
      precipitation,
      windSpeed,
      windGusts,
      weatherCode,
      isDay,
      rideabilityScore: score,
      rideabilityTier: tier,
    });
  }

  const first = hourly[0];
  const temperature = first.temperature;
  const windSpeed = first.windSpeed;
  const windGusts = first.windGusts;
  const isDay = first.isDay;
  const { score: rideabilityScore, tier: rideabilityTier } = computeRideabilityScore({
    temperature,
    precipitation: 0,
    precipitationProbability: 15,
    windSpeed,
    windGusts,
    weatherCode: 2,
    isDay,
  });

  const bestRideWindow = computeBestRideWindow(hourly);
  const gearTips = computeCyclistGearTips(
    {
      temperature,
      apparentTemperature: temperature,
      rain: 0,
      precipitation: 0,
      windSpeed,
      windGusts,
      cloudCover: 30,
      weatherCode: 2,
      isDay,
    },
    hourly
  );

  return {
    city: "Brussels, Belgium",
    temperature,
    apparentTemperature: temperature,
    humidity: 52,
    windSpeed,
    windGusts,
    rain: 0.0,
    precipitation: 0.0,
    cloudCover: 30,
    weatherCode: 2,
    isDay,
    condition: "Offline Seasonal Estimate",
    impactPct: "+22%",
    rideabilityScore,
    rideabilityTier,
    bestRideWindow,
    gearTips,
    hourly,
    updatedAt: new Date(safeNowMs).toISOString(),
    source: "fallback",
    stale: true,
  };
}

function cancelResponseBodySafe(res: unknown): void {
  if (!res || typeof res !== "object") return;
  try {
    const body = (res as { body?: { cancel?: () => unknown } }).body;
    if (body && typeof body.cancel === "function") {
      const result = body.cancel();
      if (result && typeof (result as Promise<unknown>).catch === "function") {
        (result as Promise<unknown>).catch(() => {});
      }
    }
  } catch {
    // Best-effort stream cleanup
  }
}

function safeReadNow(nowFn: () => number): number {
  try {
    const rawNow = nowFn();
    return isValidDateMs(rawNow) ? rawNow : Date.now();
  } catch {
    return Date.now();
  }
}

async function fetchAndCacheWeather(
  fetchFn: typeof fetch,
  nowFn: () => number,
  generation: number = cacheGeneration,
  fetchSeq: number = ++latestFetchSeq,
  clearInFlightOnCommit: boolean = false
): Promise<BrusselsWeatherReport> {
  const init: RequestInit =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? { redirect: "error", signal: AbortSignal.timeout(WEATHER_FETCH_TIMEOUT_MS) }
      : { redirect: "error" };
  const res = await fetchFn(OPEN_METEO_BRUSSELS_URL, init);
  let resOk = false;
  try {
    resOk = Boolean(res && res.ok);
  } catch (err) {
    cancelResponseBodySafe(res);
    throw err;
  }
  if (!resOk) {
    cancelResponseBodySafe(res);
    let statusText = "unknown";
    try {
      const status = res?.status;
      if (status !== undefined && status !== null) {
        statusText = String(status);
      }
    } catch {
      // Ignore hostile status getter
    }
    throw new Error(`Open-Meteo HTTP ${statusText}`);
  }
  let contentType = "";
  try {
    const rawCt = res.headers?.get?.("content-type");
    contentType = typeof rawCt === "string" ? rawCt.toLowerCase() : "";
  } catch {
    contentType = "";
  }
  if (contentType.includes("text/html") || contentType.includes("application/xhtml+xml")) {
    cancelResponseBodySafe(res);
    throw new Error("Unexpected HTML response from Open-Meteo");
  }
  const raw = await res.json();
  let hasError = false;
  let hasValidCurrent = false;
  try {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      hasError = Boolean((raw as { error?: unknown }).error);
      const cur = (raw as { current?: unknown }).current;
      if (cur && typeof cur === "object" && !Array.isArray(cur)) {
        hasValidCurrent = Number.isFinite(
          toFiniteNumber((cur as Record<string, unknown>).temperature_2m, NaN)
        );
      }
    }
  } catch {
    throw new Error("Invalid Open-Meteo payload");
  }
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    hasError ||
    !hasValidCurrent
  ) {
    throw new Error("Invalid Open-Meteo payload");
  }
  const report = parseOpenMeteoResponse(raw, "live", false);
  if (generation === cacheGeneration && fetchSeq > latestCommittedFetchSeq) {
    cachedReport = report;
    cachedAt = safeReadNow(nowFn);
    latestCommittedFetchSeq = fetchSeq;
    if (clearInFlightOnCommit) {
      inFlightRevalidation = null;
    }
  }
  return cloneWeatherReport(report);
}

/**
 * Retrieve Brussels weather with 10-minute SWR caching and deterministic offline fallback.
 */
export async function getBrusselsWeather(
  options: WeatherEngineOptions = {}
): Promise<BrusselsWeatherReport> {
  const safeOptions = options && typeof options === "object" ? options : {};
  const fetchFn = typeof safeOptions.fetchFn === "function" ? safeOptions.fetchFn : fetch;
  const nowFn = typeof safeOptions.nowFn === "function" ? safeOptions.nowFn : Date.now;
  const now = safeReadNow(nowFn);
  const generation = cacheGeneration;

  if (cachedReport && !safeOptions.forceRefresh) {
    const ageMs = now - cachedAt;
    if (ageMs >= -WEATHER_CLOCK_SKEW_TOLERANCE_MS && ageMs < WEATHER_CACHE_TTL_MS) {
      return cloneWeatherReport(cachedReport, "cache", false);
    }

    // Stale-While-Revalidate: serve warm cached data immediately while refreshing in background
    if (!inFlightRevalidation) {
      const seq = ++latestFetchSeq;
      const staleSnapshot = cloneWeatherReport(cachedReport, "stale-cache", true);
      const revalidationPromise = fetchAndCacheWeather(fetchFn, nowFn, generation, seq)
        .catch(() => (cachedReport ? cloneWeatherReport(cachedReport) : staleSnapshot))
        .finally(() => {
          if (generation === cacheGeneration && inFlightRevalidation === revalidationPromise) {
            inFlightRevalidation = null;
          }
        });
      inFlightRevalidation = revalidationPromise;
    }
    return cloneWeatherReport(cachedReport, "stale-cache", true);
  }

  try {
    return await fetchAndCacheWeather(fetchFn, nowFn, generation, ++latestFetchSeq, Boolean(safeOptions.forceRefresh));
  } catch {
    if (generation === cacheGeneration && cachedReport) {
      return cloneWeatherReport(cachedReport, "stale-cache", true);
    }
    return buildDeterministicFallbackWeather(now);
  }
}

/**
 * Report current weather cache health without triggering upstream fetches.
 */
export function getWeatherCacheStatus(nowMs: number = Date.now()): WeatherCacheStatus {
  if (!cachedReport) {
    return {
      warm: false,
      stale: false,
      ageSeconds: null,
      source: "cold",
    };
  }
  const safeNowMs = isValidDateMs(nowMs) ? nowMs : Date.now();
  const rawAgeMs = safeNowMs - cachedAt;
  const ageMs = Math.max(0, rawAgeMs);
  return {
    warm: true,
    stale: rawAgeMs < -WEATHER_CLOCK_SKEW_TOLERANCE_MS || rawAgeMs >= WEATHER_CACHE_TTL_MS,
    ageSeconds: Math.round(ageMs / 1000),
    source: cachedReport.source,
  };
}

/**
 * Return cached weather report synchronously if warm (zero network I/O).
 */
export function getCachedWeatherSnapshot(): BrusselsWeatherReport | null {
  return cachedReport ? cloneWeatherReport(cachedReport) : null;
}

/**
 * Clear in-memory weather cache (used by unit tests).
 */
export function resetWeatherCache(): void {
  cacheGeneration += 1;
  latestCommittedFetchSeq = 0;
  cachedReport = null;
  cachedAt = 0;
  inFlightRevalidation = null;
}
