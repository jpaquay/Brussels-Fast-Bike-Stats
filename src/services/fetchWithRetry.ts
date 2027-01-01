/**
 * Lightweight, dependency-free fetch helper with bounded retries,
 * exponential backoff, optional per-attempt timeout, and strict
 * AbortController cancellation semantics.
 */

export const MAX_RETRIES = 5;
export const MAX_RETRY_DELAY_MS = 30_000;
export const MAX_TIMEOUT_MS = 120_000;

export interface FetchWithRetryOptions {
  /** Number of retry attempts after the initial try (default: 1, clamped 0..5). */
  retries?: number;
  /** Base delay in ms before the first retry; doubles per attempt (default: 250). */
  retryDelayMs?: number;
  /** Upper bound for exponential backoff delay in ms (default: 30000). */
  maxDelayMs?: number;
  /** Optional per-attempt timeout in ms. Timed-out attempts may be retried (clamped 0..120000). */
  timeoutMs?: number;
}

/**
 * Returns true when an error represents an AbortController cancellation.
 */
export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  try {
    const name = (err as { name?: unknown }).name;
    return typeof name === 'string' && name === 'AbortError';
  } catch {
    return false;
  }
}

/**
 * Returns true for transient HTTP status codes worth retrying.
 */
export function isRetryableStatus(status: number): boolean {
  if (typeof status !== 'number' || !Number.isFinite(status)) return false;
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function clampFinite(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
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

const HTTP_MONTH_INDEX: Readonly<Record<string, number>> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function isValidRetryAfterCalendarDate(year: number, monthIdx: number, day: number): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(monthIdx) ||
    !Number.isInteger(day) ||
    monthIdx < 0 ||
    monthIdx > 11 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const d = new Date(Date.UTC(year, monthIdx, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === monthIdx && d.getUTCDate() === day;
}

function isValidRetryAfterDateString(trimmed: string): boolean {
  const imf = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s+(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s+GMT$/i.exec(trimmed);
  if (imf) {
    const day = Number(imf[1]);
    const monthIdx = HTTP_MONTH_INDEX[imf[2].toLowerCase()];
    const year = Number(imf[3]);
    const hh = Number(imf[4]);
    const mm = Number(imf[5]);
    const ss = Number(imf[6]);
    return isValidRetryAfterCalendarDate(year, monthIdx, day) && hh <= 23 && mm <= 59 && ss <= 60;
  }
  const rfc850 = /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s+(\d{2})-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})\s+GMT$/i.exec(trimmed);
  if (rfc850) {
    const day = Number(rfc850[1]);
    const monthIdx = HTTP_MONTH_INDEX[rfc850[2].toLowerCase()];
    const yy = Number(rfc850[3]);
    const year = yy >= 50 ? 1900 + yy : 2000 + yy;
    const hh = Number(rfc850[4]);
    const mm = Number(rfc850[5]);
    const ss = Number(rfc850[6]);
    return isValidRetryAfterCalendarDate(year, monthIdx, day) && hh <= 23 && mm <= 59 && ss <= 60;
  }
  const asctime = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+(\d{4})$/i.exec(trimmed);
  if (asctime) {
    const monthIdx = HTTP_MONTH_INDEX[asctime[1].toLowerCase()];
    const day = Number(asctime[2]);
    const hh = Number(asctime[3]);
    const mm = Number(asctime[4]);
    const ss = Number(asctime[5]);
    const year = Number(asctime[6]);
    return isValidRetryAfterCalendarDate(year, monthIdx, day) && hh <= 23 && mm <= 59 && ss <= 60;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-](\d{2}):?(\d{2}))$/i.exec(trimmed);
  if (iso) {
    const year = Number(iso[1]);
    const monthIdx = Number(iso[2]) - 1;
    const day = Number(iso[3]);
    const hh = Number(iso[4]);
    const mm = Number(iso[5]);
    const ss = iso[6] !== undefined ? Number(iso[6]) : 0;
    const tzH = iso[7] !== undefined ? Number(iso[7]) : 0;
    const tzM = iso[8] !== undefined ? Number(iso[8]) : 0;
    return isValidRetryAfterCalendarDate(year, monthIdx, day) && hh <= 23 && mm <= 59 && ss <= 60 && tzH <= 23 && tzM <= 59;
  }
  return false;
}

function parseRetryAfterMs(response: unknown, maxDelayMs: number): number | null {
  if (!response || typeof response !== 'object' || maxDelayMs <= 0) return null;
  try {
    const headers = (response as { headers?: { get?: (name: string) => unknown } }).headers;
    if (!headers || typeof headers.get !== 'function') return null;
    const raw = headers.get('retry-after');
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const secs = Number(trimmed);
      if (Number.isFinite(secs) && secs >= 0) {
        return Math.min(maxDelayMs, Math.round(secs * 1000));
      }
      return null;
    }
    if (/^[+-]/.test(trimmed) || /^[0-9.\s]+$/.test(trimmed)) {
      return null;
    }
    // Accept only standard HTTP-date (IMF-fixdate, RFC-850, asctime) or ISO-8601 date strings
    // with valid calendar dates so V8 Date.parse quirks and date rollovers never stall retries.
    if (!isValidRetryAfterDateString(trimmed)) {
      return null;
    }
    const targetMs = Date.parse(trimmed);
    if (Number.isFinite(targetMs)) {
      const deltaMs = targetMs - Date.now();
      if (Number.isFinite(deltaMs)) {
        return Math.min(maxDelayMs, Math.max(0, Math.round(deltaMs)));
      }
    }
  } catch {
    // Ignore hostile headers getter errors
  }
  return null;
}

function safeErrorMessage(err: unknown): string {
  if (typeof err === 'string') return err;
  if (typeof err === 'symbol') return err.description ?? 'Unknown error';
  try {
    return String(err);
  } catch {
    return 'Unknown error';
  }
}

function safeIsAborted(signal?: AbortSignal | null): boolean {
  if (!signal) return false;
  try {
    return Boolean(signal.aborted);
  } catch {
    return false;
  }
}

function createAbortError(signal?: AbortSignal | null): Error {
  let reason: unknown;
  try {
    reason = signal?.reason;
  } catch {
    reason = undefined;
  }
  if (reason instanceof Error) {
    return reason;
  }
  const err = new Error(typeof reason === 'string' && reason.length > 0 ? reason : 'The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function sleepWithAbort(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (safeIsAborted(signal)) {
    return Promise.reject(createAbortError(signal));
  }
  if (!Number.isFinite(ms) || ms <= 0) {
    return Promise.resolve();
  }
  const boundedMs = Math.min(MAX_RETRY_DELAY_MS, ms);
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        signal?.removeEventListener?.('abort', onAbort);
      } catch {
        // Ignore listener removal errors on non-standard signals
      }
      reject(createAbortError(signal));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        signal?.removeEventListener?.('abort', onAbort);
      } catch {
        // Ignore listener removal errors on non-standard signals
      }
      if (safeIsAborted(signal)) {
        reject(createAbortError(signal));
      } else {
        resolve();
      }
    }, boundedMs);
    try {
      signal?.addEventListener?.('abort', onAbort, { once: true });
      if (safeIsAborted(signal)) {
        onAbort();
      }
    } catch {
      if (!settled && safeIsAborted(signal)) {
        settled = true;
        clearTimeout(timer);
        reject(createAbortError(signal));
      }
      // Keep the backoff timer active when a non-aborted signal throws on addEventListener
      // so retry storms cannot bypass exponential backoff.
    }
  });
}

/**
 * Execute `fetch` with bounded retry/backoff and clean AbortSignal propagation.
 *
 * - If `init.signal` is already aborted, rejects immediately without calling `fetch`.
 * - If `init.signal` aborts mid-request or during retry backoff, cancels immediately
 *   and never retries.
 * - Retries only on transient HTTP statuses (408, 429, 5xx), per-attempt timeouts,
 *   malformed response objects, or non-abort network errors.
 * - Clears per-attempt timeouts and abort listeners as soon as `fetch` settles
 *   (before backoff sleep) so no timers or listeners leak.
 */
export async function fetchWithRetry(
  url: string | URL,
  init: RequestInit = {},
  options: FetchWithRetryOptions = {},
): Promise<Response> {
  const safeInit = init && typeof init === 'object' ? init : {};
  const safeOptions = options && typeof options === 'object' ? options : {};

  const maxRetries = Math.floor(clampFinite(safeOptions.retries, 1, 0, MAX_RETRIES));
  const maxDelayMs = clampFinite(safeOptions.maxDelayMs, MAX_RETRY_DELAY_MS, 0, MAX_RETRY_DELAY_MS);
  const baseDelayMs = Math.min(maxDelayMs, clampFinite(safeOptions.retryDelayMs, 250, 0, maxDelayMs));
  const timeoutMs =
    typeof safeOptions.timeoutMs === 'number' && Number.isFinite(safeOptions.timeoutMs) && safeOptions.timeoutMs > 0
      ? Math.min(MAX_TIMEOUT_MS, safeOptions.timeoutMs)
      : 0;
  const callerSignal = safeInit.signal;

  if (safeIsAborted(callerSignal)) {
    throw createAbortError(callerSignal);
  }

  // Snapshot non-signal request properties once so a hostile signal getter is never re-invoked per retry.
  const baseInit: RequestInit = {};
  for (const key of Object.keys(safeInit)) {
    if (key === 'signal') continue;
    Object.defineProperty(baseInit, key, {
      value: (safeInit as Record<string, unknown>)[key],
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let attemptController: AbortController | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let onCallerAbort: (() => void) | null = null;
    let timedOut = false;

    const cleanupAttempt = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (onCallerAbort && callerSignal) {
        try {
          callerSignal.removeEventListener?.('abort', onCallerAbort);
        } catch {
          // Ignore listener removal errors on non-standard signals
        }
        onCallerAbort = null;
      }
      attemptController = null;
    };

    const requestInit: RequestInit = { ...baseInit };
    let retryAfterMs: number | null = null;
    let hasListenerError = false;
    let listenerError: unknown = null;

    try {
      if (timeoutMs > 0 && typeof AbortController !== 'undefined') {
        attemptController = new AbortController();
        if (callerSignal) {
          onCallerAbort = () => {
            let reason: unknown;
            try {
              reason = callerSignal.reason;
            } catch {
              reason = undefined;
            }
            attemptController?.abort(reason);
          };
          try {
            callerSignal.addEventListener?.('abort', onCallerAbort, { once: true });
          } catch (err) {
            onCallerAbort = null;
            hasListenerError = true;
            listenerError = err;
            cleanupAttempt();
            if (safeIsAborted(callerSignal)) {
              throw createAbortError(callerSignal);
            }
            throw err;
          }
          if (safeIsAborted(callerSignal)) {
            cleanupAttempt();
            throw createAbortError(callerSignal);
          }
        }
        timeoutId = setTimeout(() => {
          timedOut = true;
          attemptController?.abort(createAbortError());
        }, timeoutMs);
        requestInit.signal = attemptController.signal;
      } else if (callerSignal !== undefined) {
        requestInit.signal = callerSignal;
      }

      const response = await fetch(url, requestInit);
      cleanupAttempt();

      if (safeIsAborted(callerSignal)) {
        cancelResponseBody(response);
        throw createAbortError(callerSignal);
      }

      if (!response || typeof response !== 'object') {
        throw new TypeError('Invalid fetch response object');
      }

      let status: unknown;
      try {
        status = response.status;
      } catch (statusErr) {
        cancelResponseBody(response);
        throw statusErr;
      }

      if (
        attempt < maxRetries &&
        typeof status === 'number' &&
        isRetryableStatus(status)
      ) {
        const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
        const headerDelay = parseRetryAfterMs(response, maxDelayMs);
        cancelResponseBody(response);
        retryAfterMs = headerDelay !== null ? Math.min(maxDelayMs, Math.max(expDelay, headerDelay)) : expDelay;
      } else {
        return response;
      }
    } catch (err) {
      cleanupAttempt();

      // Caller cancellation or non-standard signal setup failure always fails immediately — never retry.
      if (safeIsAborted(callerSignal)) {
        let hasExplicitCallerReason = false;
        try {
          const reason = callerSignal?.reason;
          hasExplicitCallerReason =
            reason instanceof Error || (typeof reason === 'string' && reason.length > 0);
        } catch {
          hasExplicitCallerReason = false;
        }
        if (hasExplicitCallerReason || !isAbortError(err) || timedOut) {
          throw createAbortError(callerSignal);
        }
        throw err;
      }
      if (isAbortError(err) && !timedOut) {
        throw err;
      }
      if (hasListenerError && Object.is(err, listenerError)) {
        throw err instanceof Error ? err : new Error(safeErrorMessage(err));
      }

      if (attempt >= maxRetries) {
        throw err instanceof Error ? err : new Error(safeErrorMessage(err));
      }

      retryAfterMs = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
    } finally {
      cleanupAttempt();
    }

    if (retryAfterMs !== null) {
      await sleepWithAbort(retryAfterMs, callerSignal);
    }
  }

  // Unreachable because the loop returns or throws on the final attempt.
  throw createAbortError(callerSignal);
}
