export function sanitizeNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val;
  }
  if (typeof val === 'string') {
    const parsed = parseFloat(val.replace(/,/g, ''));
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function sanitizeString(val: unknown, fallback = ''): string {
  if (typeof val === 'string') {
    return val.trim();
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return String(val);
  }
  return fallback;
}

export function sanitizeArray<T>(val: unknown, validator?: (item: unknown) => item is T): T[] {
  if (!Array.isArray(val)) return [];
  if (!validator) return val as T[];
  return val.filter(validator);
}
