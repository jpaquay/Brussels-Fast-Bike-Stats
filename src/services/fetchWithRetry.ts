/**
 * Lightweight, dependency-free fetch helper with bounded retries,
 * exponential backoff, optional per-attempt timeout, and strict
 * AbortController cancellation semantics.
 */

export interface FetchWithRetryOptions {
  /** Number of retry attempts after the initial try (default: 1). */
  retries?: number;
  /** Base delay in ms before the first retry; doubles per attempt (default: 250). */
  retryDelayMs?: number;
  /** Optional per-attempt timeout in ms. Timed-out attempts may be retried. */
  timeoutMs?: number;
}

/**
 * Returns true when an error represents an AbortController cancellation.
 */
export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: unknown }).name === 'AbortError';
}

/**
 * Returns true for transient HTTP status codes worth retrying.
 */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function createAbortError(signal?: AbortSignal | null): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === 'AbortError') {
    return reason;
  }
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function sleepWithAbort(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms <= 0) {
    return signal?.aborted ? Promise.reject(createAbortError(signal)) : Promise.resolve();
  }
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Execute `fetch` with bounded retry/backoff and clean AbortSignal propagation.
 *
 * - If `init.signal` is already aborted, rejects immediately without calling `fetch`.
 * - If `init.signal` aborts mid-request or during retry backoff, cancels immediately
 *   and never retries.
 * - Retries only on transient HTTP statuses (408, 429, 5xx), per-attempt timeouts,
 *   or non-abort network errors.
 */
export async function fetchWithRetry(
  url: string | URL,
  init: RequestInit = {},
  options: FetchWithRetryOptions = {},
): Promise<Response> {
  const maxRetries = Math.max(0, Math.floor(options.retries ?? 1));
  const baseDelayMs = Math.max(0, options.retryDelayMs ?? 250);
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : 0;
  const callerSignal = init.signal;

  if (callerSignal?.aborted) {
    throw createAbortError(callerSignal);
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let attemptController: AbortController | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let onCallerAbort: (() => void) | null = null;
    let timedOut = false;

    const requestInit: RequestInit = { ...init };

    if (timeoutMs > 0 && typeof AbortController !== 'undefined') {
      attemptController = new AbortController();
      if (callerSignal) {
        onCallerAbort = () => attemptController?.abort(callerSignal.reason);
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
      timeoutId = setTimeout(() => {
        timedOut = true;
        attemptController?.abort(createAbortError());
      }, timeoutMs);
      requestInit.signal = attemptController.signal;
    }

    try {
      const response = await fetch(url, requestInit);

      if (callerSignal?.aborted) {
        throw createAbortError(callerSignal);
      }

      if (
        attempt < maxRetries &&
        typeof response.status === 'number' &&
        isRetryableStatus(response.status)
      ) {
        await sleepWithAbort(baseDelayMs * 2 ** attempt, callerSignal);
        continue;
      }

      return response;
    } catch (err) {
      // Caller cancellation always wins — never retry.
      if (callerSignal?.aborted || (isAbortError(err) && !timedOut)) {
        throw isAbortError(err) ? err : createAbortError(callerSignal);
      }

      if (attempt >= maxRetries) {
        throw err;
      }

      await sleepWithAbort(baseDelayMs * 2 ** attempt, callerSignal);
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      if (onCallerAbort && callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  // Unreachable because the loop returns or throws on the final attempt.
  throw createAbortError(callerSignal);
}
