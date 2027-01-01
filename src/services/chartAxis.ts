/**
 * Pure, dependency-free chart axis tick formatting and domain bound helpers.
 * Safe across zero, negative, NaN, Infinity, single-point, and huge counts.
 */

function toAxisFinite(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function getOwnOption(options: unknown, key: string): unknown {
  if (!options || typeof options !== 'object') return undefined;
  try {
    return Object.prototype.hasOwnProperty.call(options, key)
      ? (options as Record<string, unknown>)[key]
      : undefined;
  } catch {
    return undefined;
  }
}

function formatScaledUnit(abs: number, divisor: number, suffix: string): string {
  const scaled = abs / divisor;
  const rounded =
    scaled < 10 ? Math.round(scaled * 10) / 10 : Math.round(scaled);
  const formatted = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(/\.0$/, '');
  return `${formatted}${suffix}`;
}

/**
 * Format numeric count ticks compactly without producing NaN, Infinity, "-0k",
 * or overflowing strings like "25000k".
 */
export function formatAxisTick(value: unknown): string {
  const finite = toAxisFinite(value);
  if (finite === null || finite === 0) return '0';

  const abs = Math.abs(finite);
  const sign = finite < 0 ? '-' : '';

  if (abs < 1_000) {
    const rounded = Math.round(abs);
    if (rounded === 0) return '0';
    if (rounded >= 1_000) return `${sign}1k`;
    return `${sign}${rounded}`;
  }

  if (abs < 1_000_000) {
    const scaled = abs / 1_000;
    const rounded = scaled < 10 ? Math.round(scaled * 10) / 10 : Math.round(scaled);
    if (rounded >= 1_000) return `${sign}1M`;
    return `${sign}${formatScaledUnit(abs, 1_000, 'k')}`;
  }

  if (abs < 1_000_000_000) {
    const scaled = abs / 1_000_000;
    const rounded = scaled < 10 ? Math.round(scaled * 10) / 10 : Math.round(scaled);
    if (rounded >= 1_000) return `${sign}1B`;
    return `${sign}${formatScaledUnit(abs, 1_000_000, 'M')}`;
  }

  if (abs < 1_000_000_000_000) {
    const scaled = abs / 1_000_000_000;
    const rounded = scaled < 10 ? Math.round(scaled * 10) / 10 : Math.round(scaled);
    if (rounded >= 1_000) return `${sign}1T`;
    return `${sign}${formatScaledUnit(abs, 1_000_000_000, 'B')}`;
  }

  if (abs < 1e15) {
    const scaled = abs / 1_000_000_000_000;
    const rounded = scaled < 10 ? Math.round(scaled * 10) / 10 : Math.round(scaled);
    if (rounded >= 1_000) return `${sign}${(1e15).toExponential(1).replace(/\.0e/, 'e')}`;
    return `${sign}${formatScaledUnit(abs, 1_000_000_000_000, 'T')}`;
  }

  return `${sign}${abs.toExponential(1).replace(/\.0e/, 'e')}`;
}

export interface PercentTickOptions {
  min?: number;
  max?: number;
}

/**
 * Format percentage axis ticks clamped within finite bounds (default 0%–100%).
 */
export function formatPercentAxisTick(
  value: unknown,
  options: PercentTickOptions = {},
): string {
  const rawMin = getOwnOption(options, 'min');
  const rawMax = getOwnOption(options, 'max');
  const min = Number.isFinite(rawMin) ? (rawMin as number) : 0;
  const max = Number.isFinite(rawMax) && (rawMax as number) >= min
    ? (rawMax as number)
    : Math.max(min, 100);

  const finite = toAxisFinite(value);
  const clamped = finite === null ? min : Math.min(max, Math.max(min, finite));
  const scaled = clamped * 10;
  const rounded = normalizeZero(Number.isFinite(scaled) ? Math.round(scaled) / 10 : clamped);
  const label = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(/\.0$/, '');
  return `${label}%`;
}

/**
 * Compute a human-friendly ceiling (1, 2, 2.5, 5, 10 × 10^n) >= rawMax.
 */
export function niceAxisMax(rawMax: number): number {
  if (!Number.isFinite(rawMax) || rawMax <= 0) return 10;
  const exponent = Math.floor(Math.log10(rawMax));
  const magnitude = 10 ** exponent;
  if (!Number.isFinite(magnitude) || magnitude <= 0) return rawMax;

  const normalized = rawMax / magnitude;
  let multiplier = 10;
  if (normalized <= 1) multiplier = 1;
  else if (normalized <= 2) multiplier = 2;
  else if (normalized <= 2.5) multiplier = 2.5;
  else if (normalized <= 5) multiplier = 5;

  const result = multiplier * magnitude;
  return Number.isFinite(result) && result >= rawMax ? result : rawMax;
}

export interface AxisUpperBoundOptions {
  minMax?: number;
  headroomRatio?: number;
}

/**
 * Compute a non-degenerate, non-clipping upper Y/X axis bound from raw series values.
 * Handles empty arrays, all-zero/negative arrays, NaN/Infinity, single-point series,
 * and values exceeding legacy fixed ceilings.
 */
export function computeSafeAxisUpperBound(
  values: readonly unknown[],
  options: AxisUpperBoundOptions = {},
): number {
  const rawMinMax = getOwnOption(options, 'minMax');
  const rawHeadroomRatio = getOwnOption(options, 'headroomRatio');
  const minMax =
    Number.isFinite(rawMinMax) && (rawMinMax as number) > 0
      ? (rawMinMax as number)
      : 10;
  const headroomRatio =
    Number.isFinite(rawHeadroomRatio) && (rawHeadroomRatio as number) >= 0
      ? (rawHeadroomRatio as number)
      : 0.15;

  let keys: string[];
  let length: number;
  try {
    if (!Array.isArray(values) || values.length === 0) return minMax;
    length = values.length;
    keys = Object.keys(values);
  } catch {
    return minMax;
  }

  let maxVal = 0;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (!/^(?:0|[1-9]\d*)$/.test(key)) continue;
    const idx = Number(key);
    if (!Number.isSafeInteger(idx) || idx >= length) continue;
    let raw: unknown;
    try {
      raw = values[idx];
    } catch {
      continue;
    }
    const num = toAxisFinite(raw);
    if (num !== null && num > maxVal) {
      maxVal = num;
    }
  }

  if (maxVal <= 0) return minMax;
  const target = maxVal * (1 + headroomRatio);
  if (!Number.isFinite(target)) return Math.max(minMax, maxVal);
  if (target <= minMax) return minMax;
  return niceAxisMax(target);
}
