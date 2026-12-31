import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  fetchWithRetry,
  isAbortError,
  isRetryableStatus,
  MAX_RETRIES,
  MAX_RETRY_DELAY_MS,
  MAX_TIMEOUT_MS,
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

describe('fetchWithRetry R4 constants and metadata', () => {
  it('exposes defined constants', () => {
    assert.equal(typeof MAX_RETRIES, 'number');
    assert.equal(typeof MAX_RETRY_DELAY_MS, 'number');
    assert.equal(typeof MAX_TIMEOUT_MS, 'number');
    assert.ok(MAX_RETRIES > 0);
  });
});

describe('fetchWithRetry R4 helper functions', () => {
  it('isAbortError handles standard AbortError, custom names, and non-error inputs', () => {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    assert.equal(isAbortError(err), true);
    assert.equal(isAbortError({ name: 'AbortError' }), true);
    assert.equal(isAbortError(new Error('TypeError')), false);
    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError(undefined), false);
    assert.equal(isAbortError('AbortError'), false);
    assert.equal(isAbortError(123), false);
  });

  it('isRetryableStatus correctly categorizes HTTP status codes and malformed inputs', () => {
    const retryable = [408, 429, 500, 502, 503, 504, 599];
    for (const code of retryable) {
      assert.equal(isRetryableStatus(code), true, `Expected status ${code} to be retryable`);
    }

    const nonRetryable = [200, 201, 204, 301, 400, 401, 403, 404, 422];
    for (const code of nonRetryable) {
      assert.equal(isRetryableStatus(code), false, `Expected status ${code} not to be retryable`);
    }

    assert.equal(isRetryableStatus(NaN), false);
    assert.equal(isRetryableStatus(Infinity), false);
    assert.equal(isRetryableStatus('503' as unknown as number), false);
  });
});

describe('fetchWithRetry R4 core semantics and edge cases', () => {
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
          () => fetchWithRetry('https://api.example.com/data', { signal: controller.signal }, { retries: 2, retryDelayMs: 0 }),
          (err: unknown) => isAbortError(err),
        );
      },
    );
    assert.equal(calls, 0);
  });

  it('successfully returns response on first try if successful', async () => {
    let calls = 0;
    const res = await withMockFetch(
      async () => {
        calls += 1;
        return { ok: true, status: 200, json: async () => ({ success: true }) };
      },
      () => fetchWithRetry('https://api.example.com/data', {}, { retries: 2, retryDelayMs: 0 }),
    );
    assert.equal(calls, 1);
    assert.equal(res.status, 200);
  });

  it('retries transient status codes (408, 429, 5xx) and succeeds on eventual success', async () => {
    let calls = 0;
    const res = await withMockFetch(
      async () => {
        calls += 1;
        if (calls === 1) return { ok: false, status: 503, body: { cancel: () => {} } };
        if (calls === 2) return { ok: false, status: 429, body: { cancel: () => {} } };
        return { ok: true, status: 200 };
      },
      () => fetchWithRetry('https://api.example.com/data', {}, { retries: 3, retryDelayMs: 0 }),
    );
    assert.equal(calls, 3);
    assert.equal(res.status, 200);
  });

  it('exhausts retries on persistent transient status code and returns last response', async () => {
    let calls = 0;
    const res = await withMockFetch(
      async () => {
        calls += 1;
        return { ok: false, status: 503, body: { cancel: () => {} } };
      },
      () => fetchWithRetry('https://api.example.com/data', {}, { retries: 2, retryDelayMs: 0 }),
    );
    assert.equal(calls, 3); // initial + 2 retries
    assert.equal(res.status, 503);
  });

  it('does not retry non-retryable 4xx status codes (e.g., 404)', async () => {
    let calls = 0;
    const res = await withMockFetch(
      async () => {
        calls += 1;
        return { ok: false, status: 404 };
      },
      () => fetchWithRetry('https://api.example.com/data', {}, { retries: 3, retryDelayMs: 0 }),
    );
    assert.equal(calls, 1);
    assert.equal(res.status, 404);
  });

  it('retries malformed response objects and throws TypeError upon exhaustion', async () => {
    let calls = 0;
    await withMockFetch(
      async () => {
        calls += 1;
        return null;
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('https://api.example.com/data', {}, { retries: 1, retryDelayMs: 0 }),
          TypeError,
        );
      },
    );
    assert.equal(calls, 2);
  });

  it('retries network errors / TypeErrors and throws error upon exhaustion', async () => {
    let calls = 0;
    await withMockFetch(
      async () => {
        calls += 1;
        throw new TypeError('Failed to fetch');
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('https://api.example.com/data', {}, { retries: 2, retryDelayMs: 0 }),
          /Failed to fetch/,
        );
      },
    );
    assert.equal(calls, 3);
  });

  it('cancels immediately on caller abort mid-request and never retries', async () => {
    const controller = new AbortController();
    let calls = 0;

    await withMockFetch(
      async (_url, init) => {
        calls += 1;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
          controller.abort();
        });
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('https://api.example.com/data', { signal: controller.signal }, { retries: 3, retryDelayMs: 50 }),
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
          () => fetchWithRetry('https://api.example.com/data', { signal: controller.signal }, { retries: 2, retryDelayMs: 5000 }),
          (err: unknown) => isAbortError(err),
        );
      },
    );
    assert.equal(calls, 1);
    assert.ok(Date.now() - start < 1500, 'Backoff sleep must abort immediately');
  });

  it('handles per-attempt timeout and succeeds on retry or rejects when all attempts timeout', async () => {
    let calls = 0;
    const res = await withMockFetch(
      async (_url, init) => {
        calls += 1;
        if (calls === 1) {
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('Timeout');
              err.name = 'AbortError';
              reject(err);
            });
          });
        }
        return { ok: true, status: 200 };
      },
      () => fetchWithRetry('https://api.example.com/data', {}, { retries: 1, retryDelayMs: 0, timeoutMs: 30 }),
    );
    assert.equal(calls, 2);
    assert.equal(res.status, 200);

    let timeoutCalls = 0;
    await withMockFetch(
      async (_url, init) => {
        timeoutCalls += 1;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Timeout');
            err.name = 'AbortError';
            reject(err);
          });
        });
      },
      async () => {
        await assert.rejects(
          () => fetchWithRetry('https://api.example.com/data', {}, { retries: 1, retryDelayMs: 0, timeoutMs: 20 }),
          (err: unknown) => isAbortError(err),
        );
      },
    );
    assert.equal(timeoutCalls, 2);
  });

  it('sanitizes and clamps invalid or extreme option inputs', async () => {
    let calls = 0;
    const res = await withMockFetch(
      async () => {
        calls += 1;
        return { ok: true, status: 200 };
      },
      () =>
        fetchWithRetry(
          'https://api.example.com/data',
          {},
          {
            retries: -5 as unknown as number,
            retryDelayMs: NaN,
            maxDelayMs: Infinity,
            timeoutMs: -100,
          },
        ),
    );
    assert.equal(calls, 1);
    assert.equal(res.status, 200);
  });
});
