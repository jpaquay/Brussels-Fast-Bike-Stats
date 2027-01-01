import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import {
  MAX_RESPONSE_BYTES,
  normalizeBaseUrl,
  isCacheControlSane,
  runLiveSiteAudit,
  formatMarkdownReport,
  formatTextReport,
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

class MockReq extends EventEmitter {
  destroyed = false;
  destroy() {
    this.destroyed = true;
    return this;
  }
  setTimeout(_ms: number, _cb?: () => void) {
    return this;
  }
}

class MockRes extends EventEmitter {
  statusCode: number;
  headers: Record<string, string | string[]>;
  complete = true;
  resumed = false;
  destroyed = false;
  constructor(statusCode: number, headers: Record<string, string | string[]> = {}) {
    super();
    this.statusCode = statusCode;
    this.headers = headers;
  }
  resume() {
    this.resumed = true;
    return this;
  }
  pipe(dest: EventEmitter) {
    process.nextTick(() => dest.emit('finish'));
    return dest;
  }
  unpipe() {
    return this;
  }
  destroy() {
    this.destroyed = true;
    return this;
  }
}

function makeMockFs(overrides: Record<string, unknown> = {}) {
  let unlinked = 0;
  const fsImpl = {
    constants: {
      O_WRONLY: 1,
      O_CREAT: 64,
      O_TRUNC: 512,
      O_NOFOLLOW: 131072,
      O_NONBLOCK: 2048,
    },
    lstatSync: () => {
      const err: NodeJS.ErrnoException = new Error('ENOENT');
      err.code = 'ENOENT';
      throw err;
    },
    createWriteStream: () => {
      const emitter = new EventEmitter() as EventEmitter & {
        close: (cb?: (err?: Error | null) => void) => void;
      };
      emitter.close = (cb?: (err?: Error | null) => void) => {
        if (cb) cb(null);
      };
      return emitter;
    },
    unlink: (_filePath: string, cb?: () => void) => {
      unlinked += 1;
      if (cb) cb();
    },
    ...overrides,
  };
  return { fsImpl, getUnlinked: () => unlinked };
}

function makeHealthyFetch(overrides: Record<string, () => Response> = {}): typeof fetch {
  return (async (input: URL | RequestInfo) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const { pathname } = new URL(urlStr);
    if (overrides[pathname]) {
      return overrides[pathname]();
    }
    if (pathname === '/') {
      return new Response('<!doctype html><html><body>ok</body></html>', {
        status: 200,
        headers: {
          'strict-transport-security': 'max-age=31536000; includeSubDomains',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'content-security-policy': "default-src 'self'",
          'referrer-policy': 'strict-origin-when-cross-origin',
          'permissions-policy': 'geolocation=()',
        },
      });
    }
    if (pathname === '/api/healthz') {
      return new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }
    if (pathname === '/nd-analytics.js') {
      return new Response('// ok', {
        status: 200,
        headers: { 'cache-control': 'public, max-age=300' },
      });
    }
    if (pathname === '/sw.js') {
      return new Response('// ok', {
        status: 200,
        headers: { 'cache-control': 'public, max-age=60' },
      });
    }
    return new Response('<!doctype html><html><body>spa</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }) as typeof fetch;
}

describe('[BFBS-HARDEN-R119] Deep audit: scripts & vite.config.ts SSRF/redirect/deny edges', () => {
  describe('1. scripts/audit_live_site.ts — bounded body read, Content-Disposition attachment, extra script MIMEs, bidi/separator controls & safe-int directives', () => {
    it('rejects Unicode bidi overrides and line separators in normalizeBaseUrl and redirect Location headers', async () => {
      for (const badChar of ['\u202e', '\u2028', '\u2029', '\u2066', '\u200f']) {
        assert.throws(() => normalizeBaseUrl(`https://example.com/${badChar}path`), /Invalid characters/);
      }

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.com',
        fetchImpl: makeHealthyFetch({
          '/': () =>
            ({
              status: 302,
              redirected: false,
              url: 'https://example.com/',
              headers: {
                get: (name: string) =>
                  name.toLowerCase() === 'location' ? 'https://example.com/\u202enext' : null,
              },
              body: null,
            }) as unknown as Response,
        }),
      });
      const homeFetch = report.checks.find((c) => c.id === 'home-fetch');
      assert.equal(homeFetch?.passed, false);
      assert.match(homeFetch?.actual ?? '', /Invalid characters/i);
    });

    it('enforces MAX_RESPONSE_BYTES cap in safeReadText for oversized Content-Length and streaming bodies', async () => {
      let streamCancelled = false;
      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.com',
        fetchImpl: makeHealthyFetch({
          '/api/healthz': () =>
            new Response('{"status":"ok"}', {
              status: 200,
              headers: {
                'content-type': 'application/json',
                'content-length': String(MAX_RESPONSE_BYTES + 1),
              },
            }),
          '/server.cjs': () => {
            const stream = new ReadableStream<Uint8Array>({
              pull(controller) {
                controller.enqueue(new Uint8Array(MAX_RESPONSE_BYTES + 16));
              },
              cancel() {
                streamCancelled = true;
              },
            });
            return new Response(stream, {
              status: 200,
              headers: { 'content-type': 'application/javascript' },
            });
          },
        }),
      });

      const healthzBody = report.checks.find((c) => c.id === 'healthz-json-body');
      assert.equal(healthzBody?.passed, false);
      assert.match(healthzBody?.actual ?? '', /maximum allowed size/i);

      const cjsCheck = report.checks.find((c) => c.id === 'server-cjs-not-exposed');
      assert.equal(cjsCheck?.passed, false);
      assert.match(cjsCheck?.actual ?? '', /maximum allowed size/i);
      assert.equal(streamCancelled, true);
    });

    it('flags Content-Disposition: attachment and application/wasm or text/x-js as exposed on /server.cjs and /server.cjs.map', async () => {
      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.com',
        fetchImpl: makeHealthyFetch({
          '/server.cjs': () =>
            new Response('<!doctype html><html>bundle</html>', {
              status: 200,
              headers: {
                'content-type': 'text/html; charset=utf-8',
                'content-disposition': 'attachment; filename="server.cjs"',
              },
            }),
          '/server.cjs.map': () =>
            new Response('<!doctype html>{"version":3}', {
              status: 200,
              headers: { 'content-type': 'application/wasm' },
            }),
        }),
      });
      assert.equal(report.checks.find((c) => c.id === 'server-cjs-not-exposed')?.passed, false);
      assert.equal(report.checks.find((c) => c.id === 'server-cjs-map-not-exposed')?.passed, false);

      const report2 = await runLiveSiteAudit({
        baseUrl: 'https://example.com',
        fetchImpl: makeHealthyFetch({
          '/server.cjs': () =>
            new Response('<!doctype html>module.exports={}', {
              status: 200,
              headers: { 'content-type': 'text/x-js; charset=utf-8' },
            }),
          '/server.cjs.map': () =>
            new Response('<!doctype html>#!/bin/sh', {
              status: 200,
              headers: { 'content-type': 'application/x-sh' },
            }),
        }),
      });
      assert.equal(report2.checks.find((c) => c.id === 'server-cjs-not-exposed')?.passed, false);
      assert.equal(report2.checks.find((c) => c.id === 'server-cjs-map-not-exposed')?.passed, false);
    });

    it('rejects non-safe-integer max-age values in HSTS and Cache-Control and strips bidi/line-separator chars from reports', async () => {
      const unsafeInt = '9'.repeat(25);
      assert.equal(isCacheControlSane(`public, max-age=${unsafeInt}`, Number.MAX_SAFE_INTEGER + 1000).ok, false);

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.com',
        fetchImpl: makeHealthyFetch({
          '/': () =>
            new Response('<!doctype html><html></html>', {
              status: 200,
              headers: {
                'strict-transport-security': `max-age=${unsafeInt}`,
                'x-content-type-options': 'nosniff',
                'x-frame-options': 'DENY',
                'content-security-policy': "default-src 'self'",
                'referrer-policy': 'strict-origin-when-cross-origin',
                'permissions-policy': 'geolocation=()',
              },
            }),
        }),
      });
      assert.equal(report.checks.find((c) => c.id === 'home-hsts')?.passed, false);

      const fakeReport = {
        baseUrl: 'https://example.com/\u202e',
        auditedAt: '2026-01-01T00:00:00Z',
        timeoutMs: 5000,
        passed: false,
        summary: { total: 1, passed: 0, failed: 1 },
        checks: [
          {
            id: 'bidi-check',
            endpoint: '/\u2028api',
            description: 'desc\u2029\u2066override',
            passed: false,
            expected: 'clean',
            actual: 'val\u200f\u2069end',
          },
        ],
      };
      const md = formatMarkdownReport(fakeReport);
      const txt = formatTextReport(fakeReport);
      const bidiOrSep = /[\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
      assert.equal(bidiOrSep.test(md), false);
      assert.equal(bidiOrSep.test(txt), false);
    });
  });

  describe('2. scripts/downloadCounterPics.js & downloadJohndoePics.js — rebinding/metadata hosts, AS112/AMT IPv4, bidi controls, empty Content-Length & redirect lstatSync', () => {
    it('blocks additional loopback/rebinding domains, RFC 9476 .alt, cloud metadata hosts, special-purpose IPv4 ranges, and bidi controls', () => {
      const blocked = [
        'https://vcap.me/photo.jpg',
        'https://sub.vcap.me/photo.jpg',
        'https://traefik.me/photo.jpg',
        'https://127-0-0-1.traefik.me/photo.jpg',
        'https://local.gd/photo.jpg',
        'https://sub.local.gd/photo.jpg',
        'https://rbndr.us/photo.jpg',
        'https://7f000001.rbndr.us/photo.jpg',
        'https://rebind.network/photo.jpg',
        'https://host.alt/photo.jpg',
        'https://metadata.aliyun.com/latest',
        'https://sub.metadata.aliyun.com/latest',
        'https://metadata.hetzner.cloud/hetzner',
        'https://metadata.digitalocean.com/metadata',
        'https://192.31.196.1/photo.jpg',
        'https://192.52.193.1/photo.jpg',
        'https://192.175.48.1/photo.jpg',
        'https://images.unsplash.com/\u202ephoto.jpg',
        'https://images.unsplash.com/\u2028photo.jpg',
      ];
      for (const bad of blocked) {
        assert.throws(() => validateCounterUrl(bad), `downloadCounterPics should block ${bad}`);
        assert.throws(() => validateJohndoeUrl(bad), `downloadJohndoePics should block ${bad}`);
      }
      assert.equal(validateCounterUrl('https://192.31.197.1/photo.jpg'), 'https://192.31.197.1/photo.jpg');
      assert.equal(validateJohndoeUrl('https://192.52.194.1/photo.webp'), 'https://192.52.194.1/photo.webp');
    });

    it('rejects empty/whitespace-only Content-Length headers and C1 control chars in destPath/destDir', async () => {
      const noopHttps = {
        get: () => {
          throw new Error('must not hit network');
        },
      };
      await assert.rejects(
        downloadFile('https://example.org/a.jpg', '/tmp/bad\u009b.jpg', noopHttps as never, makeMockFs().fsImpl as never),
        /Invalid destination file path/,
      );
      await assert.rejects(
        downloadWebp('CB1101', noopHttps as never, makeMockFs().fsImpl as never, '/tmp/bad\u0085dir'),
        /Invalid destination directory/,
      );

      for (const badCl of ['', '   ', ['', '']]) {
        const fs1 = makeMockFs();
        await assert.rejects(
          downloadFile(
            'https://example.org/a.jpg',
            '/tmp/r119-empty-cl.jpg',
            {
              get: (_u: string, cb: (res: MockRes) => void) => {
                cb(new MockRes(200, { 'content-length': badCl }));
                return new MockReq();
              },
            } as never,
            fs1.fsImpl as never,
          ),
          /Invalid Content-Length/i,
        );
        assert.equal(fs1.getUnlinked(), 1);

        const fs2 = makeMockFs();
        await assert.rejects(
          downloadWebp(
            'CB1101',
            {
              get: (_u: string, _opts: unknown, cb: (res: MockRes) => void) => {
                cb(new MockRes(200, { 'content-length': badCl }));
                return new MockReq();
              },
            } as never,
            fs2.fsImpl as never,
            os.tmpdir(),
          ),
          /Invalid Content-Length/i,
        );
        assert.equal(fs2.getUnlinked(), 1);
      }
    });

    it('re-checks lstatSync across redirect hops in downloadWebp so post-redirect symlink swap is refused', async () => {
      let lstatCalls = 0;
      let getCalls = 0;
      const swapFs = makeMockFs({
        lstatSync: () => {
          lstatCalls += 1;
          if (lstatCalls === 1) {
            const err: NodeJS.ErrnoException = new Error('ENOENT');
            err.code = 'ENOENT';
            throw err;
          }
          return {
            isSymbolicLink: () => true,
            isDirectory: () => false,
            isFile: () => false,
          };
        },
      });
      await assert.rejects(
        downloadWebp(
          'CB1101',
          {
            get: (_u: string, _opts: unknown, cb: (res: MockRes) => void) => {
              getCalls += 1;
              cb(new MockRes(302, { location: 'https://example.org/next.webp' }));
              return new MockReq();
            },
          } as never,
          swapFs.fsImpl as never,
          os.tmpdir(),
        ),
        /symlink/i,
      );
      assert.equal(getCalls, 1);
      assert.equal(lstatCalls >= 2, true);
    });
  });

  describe('3. scripts/addMockCounterTotems.py — source byte/regular-file caps, reserved names, counter_id controls, file: prefix & ffmpeg cleanup', () => {
    it('enforces MAX_SOURCE_BYTES, regular-file check, COM0/LPT0/CLOCK$, counter_id control check, file: URIs, and dest_jpg cleanup', () => {
      const scriptPath = path.resolve(process.cwd(), 'scripts', 'addMockCounterTotems.py');
      const source = fs.readFileSync(scriptPath, 'utf-8');
      assert.ok(source.includes('MAX_SOURCE_BYTES'));
      assert.ok(source.includes('stat.S_ISREG(src_stat.st_mode)'));
      assert.ok(source.includes('"CLOCK$"'));
      assert.ok(source.includes('range(0, 10)'));
      assert.ok(source.includes('CONTROL_CHARS_RE.search(counter_id)'));
      assert.ok(source.includes('f"file:{dest_jpg}"'));
      assert.ok(source.includes('f"file:{tmp_webp}"'));

      const compileRes = spawnSync('python3', ['-m', 'py_compile', scriptPath], { encoding: 'utf-8' });
      if (!compileRes.error) {
        assert.equal(compileRes.status, 0, compileRes.stderr || compileRes.stdout);
      }

      const pyCheck = spawnSync(
        'python3',
        [
          '-c',
          [
            'import importlib.util, sys, tempfile',
            'from pathlib import Path',
            'spec = importlib.util.spec_from_file_location("totems", sys.argv[1])',
            'mod = importlib.util.module_from_spec(spec)',
            'spec.loader.exec_module(mod)',
            'for bad_name in ["COM0", "LPT0", "CLOCK$", "clock$"]:',
            '    try:',
            '        mod.draw_totem("/nonexistent.png", "CB1101", 100, bad_name)',
            '        raise AssertionError(f"expected ValueError for {bad_name!r}")',
            '    except ValueError:',
            '        pass',
            'for bad_id in ["", "   ", "CB1101\\n", "CB\\x9b"]:',
            '    try:',
            '        mod.draw_totem("/nonexistent.png", bad_id, 100, "CB1101")',
            '        raise AssertionError(f"expected ValueError for counter_id {bad_id!r}")',
            '    except ValueError:',
            '        pass',
            'with tempfile.TemporaryDirectory() as d:',
            '    empty = Path(d) / "empty.png"',
            '    empty.write_bytes(b"")',
            '    try:',
            '        mod.draw_totem(str(empty), "CB1101", 100, "CB1101")',
            '        raise AssertionError("expected ValueError for empty source")',
            '    except ValueError as e:',
            '        assert "file size" in str(e).lower(), str(e)',
            'print("OK")',
          ].join('\n'),
          scriptPath,
        ],
        { encoding: 'utf-8' },
      );
      if (!pyCheck.error) {
        if (pyCheck.status !== 0 && /No module named 'PIL'/.test(pyCheck.stderr || '')) {
          return;
        }
        assert.equal(pyCheck.status, 0, pyCheck.stderr || pyCheck.stdout);
        assert.match(pyCheck.stdout, /OK/);
      }
    });
  });

  describe('4. vite.config.ts — COOP headers & nested VCS/CLI/package-manager/infra deny rules', () => {
    it('sets Cross-Origin-Opener-Policy on server & preview and denies nested credentials and infra configs', () => {
      const config = viteConfigFn({ mode: 'production', command: 'build' });
      assert.equal(config.server?.headers?.['Cross-Origin-Opener-Policy'], 'same-origin');
      assert.equal(config.preview?.headers?.['Cross-Origin-Opener-Policy'], 'same-origin');

      const deny = config.server?.fs?.deny ?? [];
      for (const entry of [
        '**/.gitconfig',
        '**/.git-credentials',
        '**/.config/gh/**',
        '**/.config/hub',
        '**/.config/firebase/**',
        '**/.vault-token',
        '**/.boto',
        '**/.s3cfg',
        '**/.rclone.conf',
        '**/.curlrc',
        '**/.wgetrc',
        '**/.oci/**',
        '**/.helm/**',
        '**/.gem/credentials',
        '**/.cargo/credentials*',
        '**/.composer/auth.json',
        '**/.m2/settings.xml',
        '**/.gradle/gradle.properties',
        '**/*.{ovpn,ppk,gpg,asc,der,csr,srl}',
        '**/*.{secret,secrets}',
        '**/serviceAccount*.json',
        '**/*-service-account*.json',
        '**/firebase-export-metadata.json',
        '**/Dockerfile*',
        '**/.dockerignore',
        '**/deploy.sh',
        '**/firebase.json',
        '**/.firebaserc',
        '**/firestore.rules',
        '**/server.{ts,mts,cts,js,mjs,cjs,cjs.map}',
        '**/dist-server/**',
      ]) {
        assert.ok(deny.includes(entry), `Expected server.fs.deny to include ${entry}`);
      }
      assert.equal(deny.includes('src/**'), false);
      assert.equal(deny.includes('data/**'), false);
    });
  });
});
