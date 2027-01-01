import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  normalizeBaseUrl,
  isCacheControlSane,
  runLiveSiteAudit,
} from '../scripts/audit_live_site.ts';
import {
  validateDownloadUrl as validateCounterUrl,
  downloadFile,
} from '../scripts/downloadCounterPics.js';
import {
  validateDownloadUrl as validateJohndoeUrl,
  downloadWebp,
} from '../scripts/downloadJohndoePics.js';
import viteConfigFn from '../vite.config';

class MockReq extends EventEmitter {
  destroyed = false;
  setTimeoutCalls = 0;
  destroy() {
    this.destroyed = true;
  }
  setTimeout() {
    this.setTimeoutCalls += 1;
    return this;
  }
}

class MockRes extends EventEmitter {
  resumed = false;
  destroyed = false;
  unpiped = false;
  constructor(
    public statusCode: number,
    public headers: Record<string, string | string[]> = {},
  ) {
    super();
  }
  resume() {
    this.resumed = true;
  }
  destroy() {
    this.destroyed = true;
  }
  unpipe() {
    this.unpiped = true;
  }
  pipe(dest: any) {
    process.nextTick(() => dest.end());
    return dest;
  }
}

function makeMockFs(extra: Record<string, unknown> = {}) {
  const unlinked: string[] = [];
  let createCalls = 0;
  const fsImpl = {
    createWriteStream: () => {
      createCalls += 1;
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
    unlink: (target: string, cb?: () => void) => {
      unlinked.push(target);
      if (cb) cb();
    },
    ...extra,
  };
  return { fsImpl, unlinked, getCreateCalls: () => createCalls };
}

function makeHealthyRoutes(): Record<string, () => Response> {
  return {
    '/': () =>
      new Response('<!doctype html><html><body>ok</body></html>', {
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
      new Response('/* ok */', {
        status: 200,
        headers: { 'cache-control': 'public, max-age=300' },
      }),
    '/sw.js': () =>
      new Response('/* ok */', {
        status: 200,
        headers: { 'cache-control': 'no-cache' },
      }),
    '/server.cjs': () => new Response('Not Found', { status: 404 }),
    '/server.cjs.map': () => new Response('Not Found', { status: 404 }),
  };
}

describe('[BFBS-HARDEN-R99] Deep audit: scripts/* & vite.config.ts SSRF/redirect/deny edges', () => {
  describe('1. scripts/audit_live_site.ts scheme-relative creds, quoted directives & legacy MIME exposures', () => {
    it('rejects scheme-relative empty-credential redirects (//@host and //:@host) in validateRedirectTarget', async () => {
      const routes = makeHealthyRoutes();
      routes['/sw.js'] = () =>
        new Response(null, {
          status: 302,
          headers: { location: '//@example.invalid/sw-next.js' },
        });
      routes['/nd-analytics.js'] = () =>
        new Response(null, {
          status: 307,
          headers: { location: '//:@example.invalid/nd-next.js' },
        });

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        timeoutMs: 2_000,
        fetchImpl: async (input) => routes[new URL(String(input)).pathname](),
      });

      assert.match(report.checks.find((c) => c.id === 'sw-fetch')?.actual ?? '', /credentials/i);
      assert.match(report.checks.find((c) => c.id === 'nd-analytics-fetch')?.actual ?? '', /credentials/i);
      assert.throws(() => normalizeBaseUrl('//@example.invalid'), /Credentials/i);
    });

    it('rejects quoted bare max-age/s-maxage and trailing junk after quoted values in Cache-Control and HSTS', async () => {
      assert.equal(isCacheControlSane('public, "max-age"', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, "s-maxage"', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, max-age="300"evil', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, s-maxage="120"extra', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, max-age="300", must-revalidate', 3_600).ok, true);

      const routes = makeHealthyRoutes();
      routes['/'] = () =>
        new Response('<!doctype html><html></html>', {
          status: 200,
          headers: {
            'strict-transport-security': 'max-age="31536000"extra',
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY',
            'content-security-policy': "default-src 'self'",
            'referrer-policy': 'strict-origin-when-cross-origin',
            'permissions-policy': 'camera=()',
          },
        });
      const r1 = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        timeoutMs: 2_000,
        fetchImpl: async (input) => routes[new URL(String(input)).pathname](),
      });
      assert.equal(r1.checks.find((c) => c.id === 'home-hsts')?.passed, false);

      routes['/'] = () =>
        new Response('<!doctype html><html></html>', {
          status: 200,
          headers: {
            'strict-transport-security': 'max-age=31536000; "max-age"',
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY',
            'content-security-policy': "default-src 'self'",
            'referrer-policy': 'strict-origin-when-cross-origin',
            'permissions-policy': 'camera=()',
          },
        });
      const r2 = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        timeoutMs: 2_000,
        fetchImpl: async (input) => routes[new URL(String(input)).pathname](),
      });
      assert.equal(r2.checks.find((c) => c.id === 'home-hsts')?.passed, false);
    });

    it('flags /server.cjs and /server.cjs.map served with legacy x-javascript or x-sourcemap MIME even with HTML prefix', async () => {
      const routes = makeHealthyRoutes();
      routes['/server.cjs'] = () =>
        new Response('<!doctype html>/* legacy js */', {
          status: 200,
          headers: { 'content-type': 'application/x-javascript; charset=utf-8' },
        });
      routes['/server.cjs.map'] = () =>
        new Response('<html>{"version":3}</html>', {
          status: 200,
          headers: { 'content-type': 'application/x-sourcemap' },
        });

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        timeoutMs: 2_000,
        fetchImpl: async (input) => routes[new URL(String(input)).pathname](),
      });

      assert.equal(report.checks.find((c) => c.id === 'server-cjs-not-exposed')?.passed, false);
      assert.equal(report.checks.find((c) => c.id === 'server-cjs-map-not-exposed')?.passed, false);
    });
  });

  describe('2. scripts/downloadCounterPics.js & downloadJohndoePics.js SSRF, Content-Length, symlink & timer edges', () => {
    it('blocks scheme-relative empty-credential redirect targets, SRv6 (5f00::/16), AMT (2001:3::/32) & internal discovery hosts', () => {
      const relativeBlocked = ['//@example.com/img.jpg', '//:@example.com/img.jpg'];
      for (const rel of relativeBlocked) {
        assert.throws(() => validateCounterUrl(rel, 'https://example.com/start.jpg'), /credentials/i);
        assert.throws(() => validateJohndoeUrl(rel, 'https://example.com/start.jpg'), /credentials/i);
      }

      const absoluteBlocked = [
        'https://[5f00::1]/img.jpg',
        'https://[5f00:abcd::1]/img.jpg',
        'https://[2001:3::1]/img.jpg',
        'https://[2001:3:abcd::1]/img.jpg',
        'https://metadata/computeMetadata/v1/',
        'https://instance-data/latest/meta-data/',
        'https://box.localdomain/img.jpg',
        'https://router.home.arpa/img.jpg',
      ];
      for (const bad of absoluteBlocked) {
        assert.throws(() => validateCounterUrl(bad), `downloadCounterPics must block ${bad}`);
        assert.throws(() => validateJohndoeUrl(bad), `downloadJohndoePics must block ${bad}`);
      }

      const allowed = [
        'https://cdn.example.com/photos/counter.jpg',
        'https://[2001:4860:4860::8888]/img.jpg',
        'https://[5f01::1]/img.jpg',
      ];
      for (const ok of allowed) {
        assert.equal(validateCounterUrl(ok), ok);
        assert.equal(validateJohndoeUrl(ok), ok);
      }
    });

    it('rejects conflicting duplicate, malformed, and negative Content-Length headers in both downloaders', async () => {
      const cases = [
        { header: ['100', String(30 * 1024 * 1024)], match: /conflicting|maximum allowed size/i },
        { header: ['100', '200'], match: /conflicting/i },
        { header: '-5', match: /invalid content-length/i },
        { header: '123abc', match: /invalid content-length/i },
        { header: '1e20', match: /invalid content-length/i },
      ];

      for (const tc of cases) {
        const fs1 = makeMockFs();
        await assert.rejects(
          downloadFile(
            'https://example.com/bad-cl.jpg',
            '/tmp/r99-bad-cl.jpg',
            {
              get: (_u: string, cb: any) => {
                cb(new MockRes(200, { 'content-length': tc.header }));
                return new MockReq();
              },
            } as any,
            fs1.fsImpl as any,
          ),
          tc.match,
        );
        assert.equal(fs1.unlinked.length, 1);

        const fs2 = makeMockFs();
        await assert.rejects(
          downloadWebp(
            'CB1101',
            {
              get: (_u: string, _opts: any, cb: any) => {
                cb(new MockRes(200, { 'content-length': tc.header }));
                return new MockReq();
              },
            } as any,
            fs2.fsImpl as any,
            '/tmp',
          ),
          tc.match,
        );
        assert.equal(fs2.unlinked.length, 1);
      }
    });

    it('refuses symlink overwrite in downloadFile before opening stream or hitting network', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfbs-r99-sym-'));
      const victim = path.join(tmpDir, 'victim.jpg');
      const linkPath = path.join(tmpDir, 'CB1101.jpg');
      fs.writeFileSync(victim, 'untouched');
      fs.symlinkSync(victim, linkPath);

      try {
        await assert.rejects(
          downloadFile(
            'https://example.com/photo.jpg',
            linkPath,
            {
              get: () => {
                throw new Error('must not issue network request');
              },
            } as any,
            fs,
          ),
          /symlink/i,
        );
        assert.equal(fs.readFileSync(victim, 'utf-8'), 'untouched');
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('does not arm setTimeout on already-destroyed request after synchronous redirect', async () => {
      const reqs: MockReq[] = [];
      const mockFs = makeMockFs();
      await downloadFile(
        'https://example.com/a.jpg',
        '/tmp/r99-redir.jpg',
        {
          get: (_url: string, cb: any) => {
            const req = new MockReq();
            reqs.push(req);
            const res =
              reqs.length === 1
                ? new MockRes(302, { location: '//example.com/b.jpg' })
                : new MockRes(200);
            cb(res);
            return req;
          },
        } as any,
        mockFs.fsImpl as any,
      );
      assert.equal(reqs.length, 2);
      assert.equal(reqs[0].destroyed, true);
      assert.equal(reqs[0].setTimeoutCalls, 0);
      assert.equal(reqs[1].setTimeoutCalls, 1);
    });
  });

  describe('3. scripts/addMockCounterTotems.py length cap, directory refusal, O_NOFOLLOW & ffmpeg cleanup', () => {
    it('enforces MAX_OUTPUT_NAME_LEN, directory guard, O_NOFOLLOW write, and ffmpeg failure cleanup', () => {
      const scriptPath = path.resolve(process.cwd(), 'scripts', 'addMockCounterTotems.py');
      const source = fs.readFileSync(scriptPath, 'utf-8');
      assert.ok(source.includes('MAX_OUTPUT_NAME_LEN = 64'));
      assert.ok(source.includes('len(out_name) > MAX_OUTPUT_NAME_LEN'));
      assert.ok(source.includes('os.path.isdir(candidate_jpg) or os.path.isdir(candidate_webp)'));
      assert.ok(source.includes('getattr(os, "O_NOFOLLOW", 0)'));
      assert.ok(source.includes('os.unlink(dest_webp)'));

      const compileRes = spawnSync('python3', ['-m', 'py_compile', scriptPath], { encoding: 'utf-8' });
      if (!compileRes.error) {
        assert.equal(compileRes.status, 0, compileRes.stderr || compileRes.stdout);
      }
    });
  });

  describe('4. vite.config.ts dev server security headers & expanded fs.deny', () => {
    it('sets baseline security headers on dev server and denies worktree .git file, cloud caches, tsbuildinfo, logs, and db files', () => {
      const config = viteConfigFn({ mode: 'production', command: 'build' });
      assert.equal(config.server?.headers?.['X-Content-Type-Options'], 'nosniff');
      assert.equal(config.server?.headers?.['X-Frame-Options'], 'DENY');
      assert.equal(config.server?.headers?.['Referrer-Policy'], 'strict-origin-when-cross-origin');
      assert.equal(config.server?.headers?.['X-Permitted-Cross-Domain-Policies'], 'none');

      const deny = config.server?.fs?.deny ?? [];
      for (const entry of [
        '**/.git',
        '**/.firebase/**',
        '**/.gcloud/**',
        '**/*.tsbuildinfo',
        'server.mjs',
        '*.{log,bak,swp}',
        '*.{sqlite,sqlite3,db}',
      ]) {
        assert.ok(deny.includes(entry), `Expected server.fs.deny to include ${entry}`);
      }
      assert.equal(deny.includes('data/**'), false);
    });
  });
});
