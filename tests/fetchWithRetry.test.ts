import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  fetchWithRetry,
  isAbortError,
  isRetryableStatus,
} from '../src/services/fetchWithRetry';

async function withMockFetch<T>(
  mockFetch: (...args: any[]) => Promise<any>,
  fn: () => Promise<T>,
): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const had = Object.prototype.hasOwnProperty.call(g, 'fetch');
  const prev = g.fetch;
  g.fetch = mockFetch;
  try {
    return await fn();
  } finally {
    if (had) {
      g.fetch = prev;
    } else {
      delete g.fetch;
    }
  }
}

describe('fetchWithRetry helpers', () => {
  it('identifies AbortError instances and plain abort-shaped objects', () => {
    const abortErr = new Error('aborted');
    abortErr.name = 'AbortError';
    assert.equal(isAbortError(abortErr), true);
    assert.equal(isAbortError({ name: 'AbortError' }), true);
    assert.equal(isAbortError(new Error('network fail')), false);
    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError(undefined), false);
    assert.equal(isAbortError('AbortError'), false);
  });

  it('classifies retryable vs non-retryable HTTP status codes', () => {
    for (const status of [408, 429, 500, 502, 503, 504]) {
      assert.equal(isRetryableStatus(status), true, `Expected ${status} to be retryable`);
    }
    for (const status of [200, 204, 301, 400, 401, 403, 404, 422]) {
      assert.equal(isRetryableStatus(status), false, `Expected ${status} not to be retryable`);
    }
  });
});

describe('fetchWithRetry cancellation and retry semantics', () => {
  it('rejects immediately without calling fetch when signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;

    await withMockFetch(
      async () => {
        calls += 1;
        return { ok: true, status: 200 };
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('/api/bike-data', { signal: controller.signal }, { retries: 2, retryDelayMs: 0 }),
          (err: unknown) => isAbortError(err),
        );
      },
    );
    assert.equal(calls, 0);
  });

  it('retries transient HTTP statuses and returns first healthy response', async () => {
    let calls = 0;
    const result = await withMockFetch(
      async () => {
        calls += 1;
        if (calls === 1) return { ok: false, status: 503 };
        if (calls === 2) return { ok: false, status: 429 };
        return { ok: true, status: 200, marker: 'ok' };
      },
      () => fetchWithRetry('/api/weather', {}, { retries: 2, retryDelayMs: 0 }),
    );
    assert.equal(calls, 3);
    assert.equal((result as unknown as { marker: string }).marker, 'ok');
  });

  it('does not retry non-retryable 4xx responses or mock responses without numeric status', async () => {
    let calls404 = 0;
    const res404 = await withMockFetch(
      async () => {
        calls404 += 1;
        return { ok: false, status: 404 };
      },
      () => fetchWithRetry('/api/missing', {}, { retries: 2, retryDelayMs: 0 }),
    );
    assert.equal(calls404, 1);
    assert.equal(res404.status, 404);

    let callsNoStatus = 0;
    const resNoStatus = await withMockFetch(
      async () => {
        callsNoStatus += 1;
        return { ok: false };
      },
      () => fetchWithRetry('/api/mock', {}, { retries: 2, retryDelayMs: 0 }),
    );
    assert.equal(callsNoStatus, 1);
    assert.equal(resNoStatus.ok, false);
  });

  it('retries transient network failures and throws after exhausting retries', async () => {
    let calls = 0;
    const ok = await withMockFetch(
      async () => {
        calls += 1;
        if (calls === 1) throw new TypeError('temporary socket reset');
        return { ok: true, status: 200 };
      },
      () => fetchWithRetry('/api/corridors', {}, { retries: 1, retryDelayMs: 0 }),
    );
    assert.equal(calls, 2);
    assert.equal(ok.ok, true);

    let failingCalls = 0;
    await withMockFetch(
      async () => {
        failingCalls += 1;
        throw new TypeError('persistent offline');
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('/api/corridors', {}, { retries: 1, retryDelayMs: 0 }),
          /persistent offline/,
        );
      },
    );
    assert.equal(failingCalls, 2);
  });

  it('cancels immediately on caller abort mid-request and never retries', async () => {
    const controller = new AbortController();
    let calls = 0;

    await withMockFetch(
      async (_url: string, init?: { signal?: AbortSignal }) => {
        calls += 1;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted by caller');
            err.name = 'AbortError';
            reject(err);
          });
          controller.abort();
        });
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('/api/bike-data', { signal: controller.signal }, { retries: 3, retryDelayMs: 50 }),
          (err: unknown) => isAbortError(err),
        );
      },
    );
    assert.equal(calls, 1);
  });

  it('cancels retry backoff sleep immediately when caller aborts', async () => {
    const controller = new AbortController();
    let calls = 0;
    const start = Date.now();

    await withMockFetch(
      async () => {
        calls += 1;
        queueMicrotask(() => controller.abort());
        return { ok: false, status: 503 };
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('/api/bike-data', { signal: controller.signal }, { retries: 2, retryDelayMs: 5000 }),
          (err: unknown) => isAbortError(err),
        );
      },
    );
    assert.equal(calls, 1);
    assert.ok(Date.now() - start < 1000, 'Backoff sleep must abort immediately');
  });

  it('retries a timed-out attempt and rejects with AbortError if all attempts time out', async () => {
    let calls = 0;
    const res = await withMockFetch(
      async (_url: string, init?: { signal?: AbortSignal }) => {
        calls += 1;
        if (calls === 1) {
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('timed out');
              err.name = 'AbortError';
              reject(err);
            });
          });
        }
        return { ok: true, status: 200 };
      },
      () => fetchWithRetry('/api/weather', {}, { retries: 1, retryDelayMs: 0, timeoutMs: 25 }),
    );
    assert.equal(calls, 2);
    assert.equal(res.ok, true);

    let timeoutCalls = 0;
    await withMockFetch(
      async (_url: string, init?: { signal?: AbortSignal }) => {
        timeoutCalls += 1;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('timed out');
            err.name = 'AbortError';
            reject(err);
          });
        });
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('/api/weather', {}, { retries: 1, retryDelayMs: 0, timeoutMs: 20 }),
          (err: unknown) => isAbortError(err),
        );
      },
    );
    assert.equal(timeoutCalls, 2);
  });
});
