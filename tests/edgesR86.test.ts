import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

import {
  isCacheControlSane,
  runLiveSiteAudit,
  parseCliArgs,
} from '../scripts/audit_live_site.ts';
import {
  validateDownloadUrl as validateCounterUrl,
  downloadFile,
} from '../scripts/downloadCounterPics.js';
import {
  validateDownloadUrl as validateJohndoeUrl,
  downloadWebp,
} from '../scripts/downloadJohndoePics.js';
import viteConfigFn from '../vite.config.ts';
import { fetchWithRetry } from '../src/services/fetchWithRetry';
import {
  getHistoricalCounts,
  getAggregatedStats,
  persistDailySnapshotIfNeeded,
  resetAggregatedStatsCacheForTesting,
} from '../src/services/historyStorage';

class MockReq extends EventEmitter {
  destroyed = false;
  timeoutMs: number | null = null;
  timeoutCb: (() => void) | null = null;
  destroy() {
    this.destroyed = true;
  }
  setTimeout(ms: number, cb: () => void) {
    this.timeoutMs = ms;
    this.timeoutCb = cb;
    return this;
  }
}

class MockRes extends EventEmitter {
  resumed = false;
  constructor(public statusCode: number, public headers: Record<string, string> = {}) {
    super();
  }
  resume() {
    this.resumed = true;
  }
  pipe(dest: any) {
    process.nextTick(() => {
      dest.end();
    });
    return dest;
  }
}

function makeMockFs(closeErr?: Error) {
  const unlinked: string[] = [];
  let closed = false;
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
        closed = true;
        if (typeof cb === 'function') cb(closeErr);
      };
      return stream;
    },
    unlink: (p: string, cb?: any) => {
      unlinked.push(p);
      if (typeof cb === 'function') cb();
    },
  };
  return { fsImpl, unlinked, isClosed: () => closed };
}

function makeHealthyResponses(): Record<string, Response> {
  return {
    '/': new Response('<!doctype html><html></html>', {
      status: 200,
      headers: {
        'content-type': 'text/html',
        'strict-transport-security': 'max-age=31536000',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'self'",
        'referrer-policy': 'strict-origin-when-cross-origin',
        'permissions-policy': 'camera=()',
      },
    }),
    '/api/healthz': new Response(JSON.stringify({ status: 'ok' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
    '/nd-analytics.js': new Response('/* ok */', {
      status: 200,
      headers: { 'cache-control': 'public, max-age=300' },
    }),
    '/sw.js': new Response('/* ok */', {
      status: 200,
      headers: { 'cache-control': 'no-cache' },
    }),
    '/server.cjs': new Response('Not Found', { status: 404 }),
    '/server.cjs.map': new Response('Not Found', { status: 404 }),
  };
}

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
    if (had) g.fetch = prev;
    else delete g.fetch;
  }
}

describe('[BFBS-HARDEN-R86] scripts/*, vite.config.ts & src/services/* CLI/SSRF/retry/cache edges', () => {
  afterEach(() => {
    resetAggregatedStatsCacheForTesting();
  });

  describe('1. scripts/audit_live_site.ts — manual redirect SSRF guard, depth cap & semicolon cache-control', () => {
    it('issues requests with redirect: "manual" and blocks cross-origin/downgrade/backslash/credential 302 hops without fetching target', async () => {
      const seenInitRedirects: Array<string | undefined> = [];
      const contactedUrls: string[] = [];

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.com',
        fetchImpl: async (input, init) => {
          const urlStr = String(input);
          contactedUrls.push(urlStr);
          seenInitRedirects.push(init?.redirect);
          const pathname = new URL(urlStr).pathname;
          if (pathname === '/sw.js') {
            return new Response(null, {
              status: 302,
              headers: { location: 'https://other.example.org/sw.js' },
            });
          }
          if (pathname === '/nd-analytics.js') {
            return new Response(null, {
              status: 302,
              headers: { location: 'http://example.com/nd-analytics.js' },
            });
          }
          if (pathname === '/server.cjs') {
            return new Response(null, {
              status: 302,
              headers: { location: 'https://example.com\\@evil.example/x' },
            });
          }
          if (pathname === '/server.cjs.map') {
            return new Response(null, {
              status: 302,
              headers: { location: 'https://user:pass@example.com/server.cjs.map' },
            });
          }
          return makeHealthyResponses()[pathname].clone();
        },
      });

      assert.equal(report.passed, false);
      assert.ok(seenInitRedirects.every((r) => r === 'manual'));
      assert.equal(contactedUrls.some((u) => u.includes('other.example.org')), false);
      assert.equal(contactedUrls.some((u) => u.startsWith('http://')), false);
      assert.equal(contactedUrls.some((u) => u.includes('evil.example')), false);
      assert.equal(contactedUrls.some((u) => u.includes('user:pass')), false);

      assert.match(report.checks.find((c) => c.id === 'sw-fetch')?.actual ?? '', /Cross-origin redirect/i);
      assert.match(report.checks.find((c) => c.id === 'nd-analytics-fetch')?.actual ?? '', /downgrade/i);
      assert.match(report.checks.find((c) => c.id === 'server-cjs-not-exposed')?.actual ?? '', /Invalid characters/i);
      assert.match(report.checks.find((c) => c.id === 'server-cjs-map-not-exposed')?.actual ?? '', /credentials/i);
    });

    it('follows valid same-origin manual redirects and enforces MAX_REDIRECTS=5 cap', async () => {
      let swHops = 0;
      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.com',
        fetchImpl: async (input) => {
          const url = new URL(String(input));
          if (url.pathname === '/sw.js') {
            swHops += 1;
            if (swHops === 1) {
              return new Response(null, {
                status: 307,
                headers: { location: '/sw-final.js' },
              });
            }
            return new Response('/* ok */', {
              status: 200,
              headers: { 'cache-control': 'no-cache' },
            });
          }
          if (url.pathname === '/sw-final.js') {
            return new Response('/* ok */', {
              status: 200,
              headers: { 'cache-control': 'no-cache' },
            });
          }
          if (url.pathname === '/nd-analytics.js' || url.pathname.startsWith('/loop-')) {
            const next = url.pathname === '/nd-analytics.js' ? 1 : Number(url.pathname.slice(6)) + 1;
            return new Response(null, {
              status: 302,
              headers: { location: `/loop-${next}` },
            });
          }
          return makeHealthyResponses()[url.pathname].clone();
        },
      });

      assert.equal(report.checks.find((c) => c.id === 'sw-status')?.passed, true);
      const ndFetch = report.checks.find((c) => c.id === 'nd-analytics-fetch');
      assert.equal(ndFetch?.passed, false);
      assert.match(ndFetch?.actual ?? '', /Exceeded maximum redirect depth/i);
    });

    it('detects semicolon-delimited s-maxage/max-age overrides and preserves CLI validation', () => {
      assert.equal(isCacheControlSane('max-age=10; s-maxage=999999', 3600).ok, false);
      assert.equal(isCacheControlSane('public, max-age=60;s-maxage=7200', 3600).ok, false);
      assert.equal(parseCliArgs(['--base-url', 'https://example.com/']).baseUrl, 'https://example.com');
    });
  });

  describe('2. scripts/downloadCounterPics.js & downloadJohndoePics.js — IPv6/IPv4 SSRF, close errors, sync throw & timeout', () => {
    it('blocks 6to4, Teredo, documentation, ORCHID, reserved IPv4 CIDRs, and backslashes in both downloaders', () => {
      const blocked = [
        'https://[2002:7f00:1::]/img.jpg',
        'https://[2001:0000::1]/img.jpg',
        'https://[2001:db8::1]/img.jpg',
        'https://[2001:10::1]/img.jpg',
        'https://[2001:20::1]/img.jpg',
        'https://192.0.0.1/img.jpg',
        'https://192.0.2.1/img.jpg',
        'https://192.88.99.1/img.jpg',
        'https://198.51.100.1/img.jpg',
        'https://203.0.113.1/img.jpg',
        'https://example.com\\@localhost/img.jpg',
      ];
      for (const bad of blocked) {
        assert.throws(() => validateCounterUrl(bad), `downloadCounterPics must block ${bad}`);
        assert.throws(() => validateJohndoeUrl(bad), `downloadJohndoePics must block ${bad}`);
      }
      assert.equal(validateCounterUrl('https://cdn.example.com/a.jpg'), 'https://cdn.example.com/a.jpg');
      assert.equal(validateJohndoeUrl('https://cdn.example.com/a.webp'), 'https://cdn.example.com/a.webp');
    });

    it('rejects and unlinks when file.close reports an error, sync httpsImpl.get throws, or request times out', async () => {
      const closeFailure = new Error('simulated flush failure');
      const fs1 = makeMockFs(closeFailure);
      await assert.rejects(
        downloadFile(
          'https://example.com/a.jpg',
          '/tmp/r86-close-err.jpg',
          {
            get: (_url: string, cb: any) => {
              const req = new MockReq();
              cb(new MockRes(200));
              return req;
            },
          } as any,
          fs1.fsImpl as any,
        ),
        /simulated flush failure/,
      );
      assert.equal(fs1.unlinked.length, 1);

      const fs2 = makeMockFs();
      await assert.rejects(
        downloadWebp(
          'CB1101',
          {
            get: () => {
              throw new Error('sync connect error');
            },
          } as any,
          fs2.fsImpl as any,
          '/tmp',
        ),
        /sync connect error/,
      );
      assert.equal(fs2.isClosed(), true);
      assert.equal(fs2.unlinked.length, 1);

      const fs3 = makeMockFs();
      let reqTimedOut: MockReq | null = null;
      await assert.rejects(
        downloadFile(
          'https://example.com/slow.jpg',
          '/tmp/r86-timeout.jpg',
          {
            get: () => {
              reqTimedOut = new MockReq();
              process.nextTick(() => reqTimedOut?.timeoutCb?.());
              return reqTimedOut;
            },
          } as any,
          fs3.fsImpl as any,
        ),
        /timed out/i,
      );
      assert.equal(reqTimedOut?.destroyed, true);
      assert.equal(fs3.unlinked.length, 1);
    });
  });

  describe('3. scripts/addMockCounterTotems.py & vite.config.ts hygiene', () => {
    it('closes PIL Image via context manager and verifies source file existence before opening', () => {
      const pySrc = fs.readFileSync(
        path.resolve(process.cwd(), 'scripts', 'addMockCounterTotems.py'),
        'utf8',
      );
      assert.ok(pySrc.includes('os.path.isfile(img_path)'));
      assert.ok(pySrc.includes('with Image.open(img_path) as raw_im:'));
    });

    it('denies data/snapshots/** alongside data/history/** in vite.config.ts without broad data/**', () => {
      const config = viteConfigFn({ mode: 'production', command: 'build' });
      const deny = config.server?.fs?.deny ?? [];
      assert.ok(deny.includes('data/history/**'));
      assert.ok(deny.includes('data/snapshots/**'));
      assert.equal(deny.includes('data/**'), false);
    });
  });

  describe('4. src/services/fetchWithRetry.ts — Retry-After clamping & throwing response.status body cancel', () => {
    it('cancels response body when response.status getter throws during retryable check', async () => {
      let cancelCalls = 0;
      let fetchCalls = 0;
      const res = await withMockFetch(
        async () => {
          fetchCalls += 1;
          if (fetchCalls === 1) {
            return {
              body: {
                cancel: () => {
                  cancelCalls += 1;
                },
              },
              get status() {
                throw new Error('broken status getter');
              },
            };
          }
          return { ok: true, status: 200 };
        },
        () => fetchWithRetry('https://example.com/data', {}, { retries: 1, retryDelayMs: 0 }),
      );
      assert.equal(res.status, 200);
      assert.equal(fetchCalls, 2);
      assert.equal(cancelCalls, 1);
    });

    it('honors Retry-After numeric seconds header clamped to maxDelayMs and ignores hostile headers getter', async () => {
      let calls = 0;
      const started = Date.now();
      const res = await withMockFetch(
        async () => {
          calls += 1;
          if (calls === 1) {
            return {
              ok: false,
              status: 429,
              headers: {
                get: (name: string) => (name.toLowerCase() === 'retry-after' ? '0.04' : null),
              },
            };
          }
          if (calls === 2) {
            return {
              ok: false,
              status: 503,
              get headers() {
                throw new Error('hostile headers');
              },
            };
          }
          return { ok: true, status: 200 };
        },
        () => fetchWithRetry('https://example.com/rate', {}, { retries: 2, retryDelayMs: 0, maxDelayMs: 120 }),
      );
      assert.equal(res.status, 200);
      assert.equal(calls, 3);
      assert.ok(Date.now() - started >= 25, 'Expected Retry-After delay to be respected');
    });
  });

  describe('5. src/services/historyStorage.ts — symlink cache refusal & daily snapshot counter/bound validation', () => {
    it('refuses and unlinks symlinked history and aggregated disk cache files without reading targets', async () => {
      const tmpTarget = path.join(os.tmpdir(), `bfbs-r86-secret-${process.pid}-${Date.now()}.txt`);
      const cacheDir = path.join(process.cwd(), 'data', 'history');
      const histFile = path.join(cacheDir, 'CB1101_20260101_20260105.json');
      const aggFile = path.join(cacheDir, 'aggregated-stats-v2.json');
      const hadHist = fs.existsSync(histFile);
      const prevHist = hadHist ? fs.readFileSync(histFile, 'utf-8') : null;
      const hadAgg = fs.existsSync(aggFile);
      const prevAgg = hadAgg ? fs.readFileSync(aggFile, 'utf-8') : null;

      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(
        tmpTarget,
        JSON.stringify({ data: { CB1101_20260101: { featureID: 'CB1101', count_date: '2026-01-01', count: 123 } } }),
        'utf-8',
      );

      try {
        if (fs.existsSync(histFile)) fs.unlinkSync(histFile);
        fs.symlinkSync(tmpTarget, histFile);

        const histRes = await withMockFetch(
          async () => new Response('offline', { status: 503 }),
          () => getHistoricalCounts('CB1101', '20260101', '20260105'),
        );
        assert.notEqual(histRes.source, 'disk');
        assert.equal(fs.existsSync(tmpTarget), true, 'Target file outside cache must remain untouched');
        assert.equal(
          (() => {
            try {
              fs.lstatSync(histFile);
              return true;
            } catch {
              return false;
            }
          })(),
          false,
          'Symlink in cache dir should have been removed',
        );

        resetAggregatedStatsCacheForTesting();
        if (fs.existsSync(aggFile)) fs.unlinkSync(aggFile);
        fs.symlinkSync(tmpTarget, aggFile);

        const aggRes = await getAggregatedStats(null);
        assert.equal(aggRes.source, 'reconciled');
        assert.equal(fs.existsSync(tmpTarget), true, 'Target file outside cache must remain untouched');
      } finally {
        resetAggregatedStatsCacheForTesting();
        if (fs.existsSync(tmpTarget)) fs.unlinkSync(tmpTarget);
        try {
          fs.lstatSync(histFile);
          fs.unlinkSync(histFile);
        } catch {
          // already removed
        }
        if (hadHist && prevHist !== null) fs.writeFileSync(histFile, prevHist, 'utf-8');
        try {
          fs.lstatSync(aggFile);
          fs.unlinkSync(aggFile);
        } catch {
          // already removed
        }
        if (hadAgg && prevAgg !== null) fs.writeFileSync(aggFile, prevAgg, 'utf-8');
      }
    });

    it('drops unknown counter IDs and refuses implausible day sums in persistDailySnapshotIfNeeded', async () => {
      const todaySnap = path.join(
        process.cwd(),
        'data',
        'snapshots',
        `${new Date().toISOString().slice(0, 10)}.json`,
      );
      const hadPrev = fs.existsSync(todaySnap);
      const prevContent = hadPrev ? fs.readFileSync(todaySnap, 'utf-8') : null;
      try {
        if (hadPrev) fs.unlinkSync(todaySnap);

        await persistDailySnapshotIfNeeded({
          UNKNOWN_ID: { year_cnt: 50000, day_cnt: 2000, hour_cnt: 100 },
        });
        assert.equal(fs.existsSync(todaySnap), false);

        await persistDailySnapshotIfNeeded({
          CB1142: { year_cnt: 500000, day_cnt: 50_000_000, hour_cnt: 100 },
        });
        assert.equal(fs.existsSync(todaySnap), false);

        await persistDailySnapshotIfNeeded({
          CB1142: { year_cnt: 120000, day_cnt: 4200, hour_cnt: 180 },
          UNKNOWN_ID: { year_cnt: 99999, day_cnt: 9999, hour_cnt: 999 },
        });
        assert.equal(fs.existsSync(todaySnap), true);
        const saved = JSON.parse(fs.readFileSync(todaySnap, 'utf-8'));
        assert.equal(Object.prototype.hasOwnProperty.call(saved.counters, 'UNKNOWN_ID'), false);
        assert.equal(Object.prototype.hasOwnProperty.call(saved.counters, 'CB1142'), true);
        assert.equal(saved.totalDayCnt, 4200);
      } finally {
        resetAggregatedStatsCacheForTesting();
        if (hadPrev && prevContent !== null) fs.writeFileSync(todaySnap, prevContent, 'utf-8');
        else if (fs.existsSync(todaySnap)) fs.unlinkSync(todaySnap);
      }
    });
  });
});
