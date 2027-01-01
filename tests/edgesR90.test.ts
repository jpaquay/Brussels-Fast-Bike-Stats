import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  runLiveSiteAudit,
  isCacheControlSane,
  formatMarkdownReport,
  type AuditReport,
} from '../scripts/audit_live_site.ts';
import {
  downloadFile,
  validateDownloadUrl as validateCounterUrl,
} from '../scripts/downloadCounterPics.js';
import {
  downloadWebp,
  validateDownloadUrl as validateJohndoeUrl,
} from '../scripts/downloadJohndoePics.js';
import viteConfigFn from '../vite.config';
import { isLikelyPii, sanitizeAnalyticsParams } from '../src/services/analytics';
import { fetchWithRetry } from '../src/services/fetchWithRetry';
import { sanitizeHistoryRecords } from '../src/services/historyStorage';
import { computeStationMomentum } from '../src/services/corridorIntelligence';
import { getBrusselsWeather, resetWeatherCache } from '../src/services/weatherEngine';
import { STATIONS } from '../src/data/stations';

class MockDownloadResponse extends EventEmitter {
  public resumed = false;
  public complete?: boolean;

  constructor(
    public statusCode: number,
    public headers: Record<string, string> = {},
    complete?: boolean,
  ) {
    super();
    this.complete = complete;
  }

  resume() {
    this.resumed = true;
  }

  pipe(dest: any) {
    return dest;
  }
}

class MockDownloadRequest extends EventEmitter {
  public destroyed = false;
  public timeoutMs?: number;
  public timeoutCb?: () => void;

  destroy() {
    this.destroyed = true;
  }

  setTimeout(ms: number, cb: () => void) {
    this.timeoutMs = ms;
    this.timeoutCb = cb;
    return this;
  }
}

function createMockFs() {
  const unlinked: string[] = [];
  const fsImpl = {
    createWriteStream: () => {
      const stream = new EventEmitter() as any;
      stream.write = (_chunk: any, _enc?: any, cb?: any) => {
        if (typeof cb === 'function') cb();
        return true;
      };
      stream.end = (cb?: any) => {
        if (typeof cb === 'function') cb();
        stream.emit('finish');
        return stream;
      };
      stream.close = (cb?: any) => {
        if (typeof cb === 'function') cb();
      };
      return stream;
    },
    unlink: (filePath: string, cb?: () => void) => {
      unlinked.push(filePath);
      if (cb) cb();
    },
  };
  return { fsImpl, unlinked };
}

function createHealthyAuditRoutes() {
  return {
    '/': () =>
      new Response('<!doctype html><html><body>OK</body></html>', {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'strict-transport-security': 'max-age=31536000; includeSubDomains',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'content-security-policy': "default-src 'self'",
          'referrer-policy': 'strict-origin-when-cross-origin',
          'permissions-policy': 'camera=()',
        },
      }),
    '/api/healthz': () =>
      new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      }),
    '/nd-analytics.js': () =>
      new Response('/* analytics */', {
        status: 200,
        headers: { 'cache-control': 'public, max-age=300' },
      }),
    '/sw.js': () =>
      new Response('/* sw */', {
        status: 200,
        headers: { 'cache-control': 'no-cache' },
      }),
    '/server.cjs': () => new Response('Not Found', { status: 404 }),
    '/server.cjs.map': () => new Response('Not Found', { status: 404 }),
  } as Record<string, () => Response>;
}

describe('[BFBS-HARDEN-R90] Deep Audit: scripts, vite.config & services edge-case hardening', () => {
  afterEach(() => {
    resetWeatherCache();
  });

  describe('1. scripts/audit_live_site.ts HSTS, Cache-Control, JSON media-type, body timeout & Markdown escaping', () => {
    it('rejects comma-delimited HSTS max-age=0 bypass and allows x-immutable non-directive header token', async () => {
      assert.equal(isCacheControlSane('public, max-age=300, x-immutable', 86_400).ok, true);
      assert.equal(isCacheControlSane('public, max-age=300, immutable', 86_400).ok, false);
      assert.equal(isCacheControlSane('immutable', 86_400).ok, false);
      assert.equal(isCacheControlSane('max-age=300; immutable', 86_400).ok, false);

      const routes = createHealthyAuditRoutes();
      routes['/'] = () =>
        new Response('<!doctype html><html></html>', {
          status: 200,
          headers: {
            'strict-transport-security': 'max-age=31536000, max-age=0',
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY',
            'content-security-policy': "default-src 'self'",
            'referrer-policy': 'strict-origin-when-cross-origin',
            'permissions-policy': 'camera=()',
          },
        });

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        timeoutMs: 1_500,
        fetchImpl: async (input) => {
          const p = new URL(String(input)).pathname;
          return routes[p]();
        },
      });
      const hsts = report.checks.find((c) => c.id === 'home-hsts');
      assert.equal(hsts?.passed, false);
    });

    it('rejects spoofed text/html Content-Type carrying application/json parameter on /api/healthz', async () => {
      const routes = createHealthyAuditRoutes();
      routes['/api/healthz'] = () =>
        new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'content-type': 'text/html; note=application/json' },
        });

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        timeoutMs: 1_500,
        fetchImpl: async (input) => {
          const p = new URL(String(input)).pathname;
          return routes[p]();
        },
      });
      const ctCheck = report.checks.find((c) => c.id === 'healthz-content-type-json');
      assert.equal(ctCheck?.passed, false);
      assert.match(ctCheck?.actual ?? '', /SPA HTML fallback/i);
    });

    it('times out stalled response.text() body reads within --timeout-ms budget', async () => {
      const routes = createHealthyAuditRoutes();
      let cancelled = false;

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        timeoutMs: 1_000,
        fetchImpl: async (input) => {
          const p = new URL(String(input)).pathname;
          if (p === '/api/healthz') {
            return {
              status: 200,
              redirected: false,
              url: String(input),
              headers: new Headers({ 'content-type': 'application/json' }),
              body: {
                cancel: () => {
                  cancelled = true;
                  return Promise.resolve();
                },
              },
              text: () => new Promise<string>(() => {}),
            } as unknown as Response;
          }
          return routes[p]();
        },
      });
      const jsonCheck = report.checks.find((c) => c.id === 'healthz-json-body');
      assert.equal(jsonCheck?.passed, false);
      assert.match(jsonCheck?.actual ?? '', /TimeoutError/i);
      assert.equal(cancelled, true);
    });

    it('escapes backslashes, pipes, backticks, and control chars in formatMarkdownReport heading and cells', () => {
      const report: AuditReport = {
        baseUrl: 'https://example.invalid\n# injected',
        auditedAt: '2026-01-01T00:00:00.000Z`break`',
        timeoutMs: 1000,
        passed: false,
        summary: { total: 1, passed: 0, failed: 1 },
        checks: [
          {
            id: 'c1',
            endpoint: '/a\\|b',
            description: 'desc\\`tick`',
            passed: false,
            expected: 'exp',
            actual: 'bad\\|cell',
          },
        ],
      };
      const md = formatMarkdownReport(report);
      assert.ok(!md.includes('\n# injected'));
      assert.ok(md.includes('\\\\\\|'));
      assert.ok(md.includes('\\\\\\`'));
    });
  });

  describe('2. scripts/downloadCounterPics.js & downloadJohndoePics.js bounds, truncation & IPv6 site-local', () => {
    it('blocks deprecated IPv6 site-local fec0::/10 addresses in both validateDownloadUrl helpers', () => {
      for (const fn of [validateCounterUrl, validateJohndoeUrl]) {
        assert.throws(() => fn('https://[fec0::1]/photo.jpg'), /disallowed/i);
        assert.throws(() => fn('https://[feff::1]/photo.jpg'), /disallowed/i);
        assert.equal(fn('https://example.com/photo.jpg'), 'https://example.com/photo.jpg');
      }
    });

    it('rejects non-integer, NaN, and negative redirectCount and invalid destination paths', async () => {
      const mockFs = createMockFs();
      const noopHttps = { get: () => new MockDownloadRequest() };
      for (const badDepth of [NaN, -1, 1.5, 6, Infinity]) {
        await assert.rejects(
          () =>
            downloadFile(
              'https://example.com/a.jpg',
              '/tmp/r90-depth.jpg',
              noopHttps as any,
              mockFs.fsImpl as any,
              badDepth,
            ),
          /redirect depth/i,
        );
      }
      for (const badDest of ['', '   ', '/tmp/bad\0name.jpg', null as any]) {
        await assert.rejects(
          () =>
            downloadFile(
              'https://example.com/a.jpg',
              badDest,
              noopHttps as any,
              mockFs.fsImpl as any,
            ),
          /Invalid destination/i,
        );
      }
      for (const badDir of ['', '   ', '/tmp/bad\0dir', null as any]) {
        await assert.rejects(
          () => downloadWebp('CB1101', noopHttps as any, mockFs.fsImpl as any, badDir),
          /Invalid destination/i,
        );
      }
    });

    it('rejects expired total deadline across redirects without issuing network requests', async () => {
      let called = false;
      const mockFs = createMockFs();
      await assert.rejects(
        () =>
          downloadFile(
            'https://example.com/a.jpg',
            '/tmp/r90-expired.jpg',
            {
              get: () => {
                called = true;
                return new MockDownloadRequest();
              },
            } as any,
            mockFs.fsImpl as any,
            0,
            Date.now() - 10,
          ),
        /timed out/i,
      );
      assert.equal(called, false);
    });

    it('rejects truncated responses closed with complete === false and oversized streams', async () => {
      const mockFs1 = createMockFs();
      await assert.rejects(
        () =>
          downloadFile(
            'https://example.com/trunc.jpg',
            '/tmp/r90-trunc.jpg',
            {
              get: (_u: string, cb: any) => {
                const res = new MockDownloadResponse(200, {}, false);
                cb(res);
                process.nextTick(() => res.emit('close'));
                return new MockDownloadRequest();
              },
            } as any,
            mockFs1.fsImpl as any,
          ),
        /closed before completion/i,
      );
      assert.equal(mockFs1.unlinked.length, 1);

      const mockFs2 = createMockFs();
      await assert.rejects(
        () =>
          downloadWebp(
            'CB1101',
            {
              get: (_u: string, _opts: any, cb: any) => {
                const res = new MockDownloadResponse(200, {}, true);
                cb(res);
                process.nextTick(() => {
                  res.emit('data', Buffer.alloc(15 * 1024 * 1024));
                  res.emit('data', Buffer.alloc(12 * 1024 * 1024));
                });
                return new MockDownloadRequest();
              },
            } as any,
            mockFs2.fsImpl as any,
            '/tmp',
          ),
        /maximum allowed size/i,
      );
      assert.equal(mockFs2.unlinked.length, 1);
    });
  });

  describe('3. scripts/addMockCounterTotems.py syntax & safety guards', () => {
    it('compiles cleanly with python3 and enforces strict type, bounds, and ffmpeg timeout guards', () => {
      const scriptPath = path.resolve(process.cwd(), 'scripts', 'addMockCounterTotems.py');
      const source = fs.readFileSync(scriptPath, 'utf-8');
      assert.ok(source.includes('isinstance(out_name, str)'));
      assert.ok(source.includes('isinstance(counter_id, str)'));
      assert.ok(source.includes('isinstance(img_path, (str, os.PathLike))'));
      assert.ok(source.includes('timeout=60'));
      assert.ok(source.includes('sx2 - 4 >= sx1 + 4'));
      assert.ok(source.includes('except ValueError as exc:'));

      const res = spawnSync('python3', ['-m', 'py_compile', scriptPath], {
        encoding: 'utf-8',
      });
      if (!res.error) {
        assert.equal(res.status, 0, res.stderr || 'py_compile failed');
      }
    });
  });

  describe('4. vite.config.ts fs.deny hardening', () => {
    it('blocks .github workflows, stray sourcemaps, and test files without denying src/data', () => {
      const config = viteConfigFn({ mode: 'production', command: 'build' });
      const deny = config.server?.fs?.deny ?? [];
      for (const entry of ['**/.github/**', '**/*.map', 'tests/**']) {
        assert.ok(deny.includes(entry), `Expected server.fs.deny to include ${entry}`);
      }
      assert.equal(deny.includes('data/**'), false);
    });
  });

  describe('5. src/services/analytics.ts PII boundary detection', () => {
    it('detects IPv4 addresses and API tokens adjacent to underscores and github_pat_ tokens', () => {
      assert.equal(isLikelyPii('ip_192.168.1.10_end'), true);
      assert.equal(isLikelyPii('client_10.0.0.5'), true);
      assert.equal(isLikelyPii(`key_AIza${'A'.repeat(35)}`), true);
      assert.equal(isLikelyPii(`tok_ghp_${'b'.repeat(24)}`), true);
      assert.equal(isLikelyPii(`pat_github_pat_${'c'.repeat(24)}`), true);
      assert.equal(isLikelyPii('CB1101'), false);
      assert.equal(isLikelyPii('station-12345'), false);

      const cleaned = sanitizeAnalyticsParams('station_open', {
        station_id: 'ip_10.0.0.2_tag',
        corridor_id: 'canal',
      });
      assert.equal(cleaned.station_id, undefined);
      assert.equal(cleaned.corridor_id, 'canal');
    });
  });

  describe('6. src/services/fetchWithRetry.ts hostile AbortSignal listener safety', () => {
    it('does not retry spuriously when callerSignal.addEventListener throws and signal is already non-aborted or aborts', async () => {
      const origFetch = globalThis.fetch;
      let calls = 0;
      globalThis.fetch = (async () => {
        calls++;
        return new Response('ok', { status: 200 });
      }) as typeof fetch;

      try {
        let abortedFlag = false;
        const hostileSignal = {
          get aborted() {
            return abortedFlag;
          },
          get reason() {
            return new Error('custom-abort');
          },
          addEventListener() {
            abortedFlag = true;
            throw new TypeError('listener boom');
          },
          removeEventListener() {},
        } as unknown as AbortSignal;

        await assert.rejects(
          () =>
            fetchWithRetry(
              'https://example.invalid/ping',
              { signal: hostileSignal },
              { retries: 2, retryDelayMs: 0, timeoutMs: 2_000 },
            ),
          /custom-abort/,
        );
        assert.equal(calls, 0);

        const nonAbortedThrowingSignal = {
          aborted: false,
          reason: undefined,
          addEventListener() {
            throw new TypeError('listener non-aborted boom');
          },
          removeEventListener() {},
        } as unknown as AbortSignal;

        await assert.rejects(
          () =>
            fetchWithRetry(
              'https://example.invalid/ping',
              { signal: nonAbortedThrowingSignal },
              { retries: 2, retryDelayMs: 0, timeoutMs: 2_000 },
            ),
          /listener non-aborted boom/,
        );
        assert.equal(calls, 0);
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

  describe('7. src/services/historyStorage.ts hostile array & directory guard', () => {
    it('skips sparse holes and throwing array element getters inside sanitizeHistoryRecords', () => {
      const hostileSeries: unknown[] = [10, undefined, 25];
      Object.defineProperty(hostileSeries, 1, {
        enumerable: true,
        get() {
          throw new Error('getter explosion');
        },
      });
      const sanitized = sanitizeHistoryRecords(
        {
          CB1101: hostileSeries,
          CB1142: {
            featureID: 'CB1142',
            count_date: '2026-03-15',
            count: 420,
          },
        },
        'CB1101',
      );
      assert.deepEqual(sanitized.CB1101, [10, 25]);
      assert.deepEqual(sanitized.CB1142, {
        featureID: 'CB1142',
        count_date: '2026-03-15',
        count: 420,
      });
    });
  });

  describe('8. src/services/corridorIntelligence.ts own-property reading safety', () => {
    it('ignores inherited prototype counts and throwing getters on LiveCounterReading and trims observedAt', () => {
      const station = STATIONS[0];
      const inheritedReading = Object.create({
        day_cnt: 99_999,
        hour_cnt: 9_999,
        cnt_time: '2026-01-01T00:00:00Z',
      });
      const m1 = computeStationMomentum(station, inheritedReading, { seasonalFactor: 1 });
      assert.equal(m1.liveDayCount, 0);
      assert.equal(m1.liveHourCount, 0);
      assert.equal(m1.observedAt, null);

      const throwingReading: Record<string, unknown> = { cnt_time: '  2026-05-01T12:00:00Z  ' };
      Object.defineProperty(throwingReading, 'day_cnt', {
        enumerable: true,
        get() {
          throw new Error('boom');
        },
      });
      const m2 = computeStationMomentum(station, throwingReading as any, { seasonalFactor: 1 });
      assert.equal(m2.liveDayCount, 0);
      assert.equal(m2.observedAt, '2026-05-01T12:00:00Z');
    });
  });

  describe('9. src/services/weatherEngine.ts throwing nowFn resilience', () => {
    it('falls back cleanly when nowFn throws during getBrusselsWeather', async () => {
      const report = await getBrusselsWeather({
        nowFn: () => {
          throw new Error('clock failure');
        },
        fetchFn: async () => {
          throw new Error('offline');
        },
      });
      assert.equal(report.source, 'fallback');
      assert.equal(report.city, 'Brussels, Belgium');
      assert.ok(Number.isFinite(report.rideabilityScore));
    });
  });
});
