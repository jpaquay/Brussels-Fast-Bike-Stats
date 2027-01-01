import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import {
  normalizeBaseUrl,
  isCacheControlSane,
  runLiveSiteAudit,
  formatMarkdownReport,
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
  const createArgs: Array<{ filePath: string; opts?: unknown }> = [];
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
    createWriteStream: (filePath: string, opts?: unknown) => {
      createArgs.push({ filePath, opts });
      const emitter = new EventEmitter() as EventEmitter & { close: (cb?: (err?: Error | null) => void) => void };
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
  return { fsImpl, createArgs, getUnlinked: () => unlinked };
}

function makeHealthyFetch(overrides: Record<string, (url: string) => Response> = {}): typeof fetch {
  return (async (input: URL | RequestInfo) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const { pathname } = new URL(urlStr);
    if (overrides[pathname]) {
      return overrides[pathname](urlStr);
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

describe('[BFBS-HARDEN-R114] Deep audit: scripts/* & vite.config.ts SSRF/redirect/deny edges', () => {
  describe('1. scripts/audit_live_site.ts — C1 controls, Cache-Control dupes/quotes, HSTS = spoof, ambiguous MIME, 206 exposure & Markdown C1 sanitization', () => {
    it('rejects C1 control characters in normalizeBaseUrl and redirect Location headers', async () => {
      assert.throws(() => normalizeBaseUrl('https://example.com/\u009b31m'), /Invalid characters/);
      assert.throws(() => normalizeBaseUrl('https://example.com/\u0085path'), /Invalid characters/);

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.com',
        fetchImpl: makeHealthyFetch({
          '/': () =>
            new Response('', {
              status: 302,
              headers: { location: 'https://example.com/\u009bnext' },
            }),
        }),
      });
      const homeFetch = report.checks.find((c) => c.id === 'home-fetch');
      assert.equal(homeFetch?.passed, false);
      assert.match(homeFetch?.actual ?? '', /Invalid characters/i);
    });

    it('rejects unbalanced quotes, C1 controls, and duplicate max-age/s-maxage directives in isCacheControlSane', () => {
      assert.equal(isCacheControlSane('public, max-age="300', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, max-age=60, foo="bar', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, max-age=60\u009b', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, max-age=60, max-age=120', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, s-maxage=60, s-maxage=120', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, max-age=60, s-maxage=120, foo="a\\"b"', 3_600).ok, true);
    });

    it('rejects HSTS headers with C1 controls or max-age= embedded after = in another directive', async () => {
      for (const badHsts of [
        'max-age=31536000; foo=max-age=0',
        'max-age=31536000; includeSubDomains\u009b',
      ]) {
        const report = await runLiveSiteAudit({
          baseUrl: 'https://example.com',
          fetchImpl: makeHealthyFetch({
            '/': () =>
              new Response('<!doctype html><html></html>', {
                status: 200,
                headers: {
                  'strict-transport-security': badHsts,
                  'x-content-type-options': 'nosniff',
                  'x-frame-options': 'DENY',
                  'content-security-policy': "default-src 'self'",
                  'referrer-policy': 'strict-origin-when-cross-origin',
                  'permissions-policy': 'geolocation=()',
                },
              }),
          }),
        });
        const hstsCheck = report.checks.find((c) => c.id === 'home-hsts');
        assert.equal(hstsCheck?.passed, false, `expected failure for HSTS: ${JSON.stringify(badHsts)}`);
      }
    });

    it('rejects comma-joined duplicate media types on /api/healthz Content-Type', async () => {
      for (const badCt of [
        'application/json; charset=utf-8, text/html',
        'application/json, text/plain',
      ]) {
        const report = await runLiveSiteAudit({
          baseUrl: 'https://example.com',
          fetchImpl: makeHealthyFetch({
            '/api/healthz': () =>
              new Response(JSON.stringify({ status: 'ok' }), {
                status: 200,
                headers: { 'content-type': badCt },
              }),
          }),
        });
        const ctCheck = report.checks.find((c) => c.id === 'healthz-content-type-json');
        assert.equal(ctCheck?.passed, false, `expected failure for Content-Type: ${badCt}`);
      }
    });

    it('flags HTTP 206 Partial Content and text/plain HTML-prefixed exposures on /server.cjs and /server.cjs.map', async () => {
      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.com',
        fetchImpl: makeHealthyFetch({
          '/server.cjs': () =>
            new Response('module.exports = {};', {
              status: 206,
              headers: { 'content-type': 'application/javascript' },
            }),
          '/server.cjs.map': () =>
            new Response('<!doctype html>{"version":3}', {
              status: 200,
              headers: { 'content-type': 'text/plain; charset=utf-8' },
            }),
        }),
      });
      const cjsCheck = report.checks.find((c) => c.id === 'server-cjs-not-exposed');
      const mapCheck = report.checks.find((c) => c.id === 'server-cjs-map-not-exposed');
      assert.equal(cjsCheck?.passed, false);
      assert.match(cjsCheck?.actual ?? '', /EXPOSED HTTP 206/);
      assert.equal(mapCheck?.passed, false);
      assert.match(mapCheck?.actual ?? '', /EXPOSED HTTP 200/);
    });

    it('strips C1 control characters in formatMarkdownReport table cells', () => {
      const md = formatMarkdownReport({
        baseUrl: 'https://example.com',
        auditedAt: '2026-01-01T00:00:00Z',
        timeoutMs: 5000,
        passed: false,
        summary: { total: 1, passed: 0, failed: 1 },
        checks: [
          {
            id: 'c1-test',
            endpoint: '/\u009b31m',
            description: 'desc\u0085line',
            passed: false,
            expected: 'clean',
            actual: 'bad\u009cvalue',
          },
        ],
      });
      assert.equal(/[\x80-\x9f]/.test(md), false, 'expected C1 control chars stripped from markdown report');
    });
  });

  describe('2. scripts/downloadCounterPics.js & downloadJohndoePics.js — single-label hosts, reserved/rebinding TLDs, metadata aliases, C1 controls & O_NONBLOCK', () => {
    it('blocks single-label hosts, reserved/rebinding suffixes, extra cloud metadata hosts, and C1 control chars', () => {
      const blocked = [
        'https://redis/dump.rdb',
        'https://postgres/status',
        'https://vault/v1/sys/health',
        'https://intranet/logo.jpg',
        'https://host.onion/pic.jpg',
        'https://host.invalid/pic.jpg',
        'https://host.example/pic.jpg',
        'https://host.test/pic.jpg',
        'https://1.0.0.127.in-addr.arpa/pic.jpg',
        'https://box.lan/pic.jpg',
        'https://box.corp/pic.jpg',
        'https://box.intranet/pic.jpg',
        'https://box.localnet/pic.jpg',
        'https://127.0.0.1.nip.io/pic.jpg',
        'https://127.0.0.1.sslip.io/pic.jpg',
        'https://127.0.0.1.xip.io/pic.jpg',
        'https://lvh.me/pic.jpg',
        'https://sub.lvh.me/pic.jpg',
        'https://sub.localtest.me/pic.jpg',
        'https://sub.metadata.aws/latest',
        'https://sub.metadata.azure.com/metadata',
        'https://sub.metadata.goog/computeMetadata',
        'https://metadata.google/computeMetadata',
        'https://metadata.packet.net/metadata',
        'https://metadata.oraclecloud.com/opc',
        'https://metadata.platformequinix.com/metadata',
        'https://metadata.tencentyun.com/latest',
        'https://images.unsplash.com/photo.jpg\u009b',
      ];
      for (const bad of blocked) {
        assert.throws(() => validateCounterUrl(bad), `downloadCounterPics should block ${bad}`);
        assert.throws(() => validateJohndoeUrl(bad), `downloadJohndoePics should block ${bad}`);
      }
      assert.equal(
        validateCounterUrl('https://images.unsplash.com/photo.jpg'),
        'https://images.unsplash.com/photo.jpg',
      );
      assert.equal(
        validateJohndoeUrl('https://example.org/photo.webp'),
        'https://example.org/photo.webp',
      );
    });

    it('rejects control chars in destPath/destDir and passes O_NONBLOCK with O_NOFOLLOW when supported', async () => {
      const noopHttps = {
        get: () => {
          throw new Error('must not issue network request');
        },
      };
      await assert.rejects(
        downloadFile('https://example.org/a.jpg', '/tmp/bad\npath.jpg', noopHttps as never, makeMockFs().fsImpl as never),
        /Invalid destination file path/,
      );
      await assert.rejects(
        downloadWebp('CB1101', noopHttps as never, makeMockFs().fsImpl as never, '/tmp/bad\rdir'),
        /Invalid destination directory/,
      );

      const expectedFlags = 1 | 64 | 512 | 131072 | 2048;
      const fs1 = makeMockFs();
      await downloadFile(
        'https://example.org/ok.jpg',
        '/tmp/r114-ok.jpg',
        {
          get: (_u: string, cb: (res: MockRes) => void) => {
            cb(new MockRes(200));
            return new MockReq();
          },
        } as never,
        fs1.fsImpl as never,
      );
      assert.deepEqual(fs1.createArgs[0]?.opts, { flags: expectedFlags });

      const fs2 = makeMockFs();
      await downloadWebp(
        'CB1101',
        {
          get: (_u: string, _opts: unknown, cb: (res: MockRes) => void) => {
            cb(new MockRes(200));
            return new MockReq();
          },
        } as never,
        fs2.fsImpl as never,
        os.tmpdir(),
      );
      assert.deepEqual(fs2.createArgs[0]?.opts, { flags: expectedFlags });
    });
  });

  describe('3. scripts/addMockCounterTotems.py — pre-convert dimension/pixel caps, O_NONBLOCK + fstat guard, -f mjpeg & chmod 0o644', () => {
    it('enforces dimension/pixel caps before RGBA conversion, O_NONBLOCK + fstat S_ISREG, explicit -f mjpeg, and chmod 0o644', () => {
      const scriptPath = path.resolve(process.cwd(), 'scripts', 'addMockCounterTotems.py');
      const source = fs.readFileSync(scriptPath, 'utf-8');
      assert.ok(source.includes('MAX_IMAGE_DIMENSION'));
      assert.ok(source.includes('MAX_IMAGE_PIXELS'));
      assert.ok(source.includes('getattr(os, "O_NONBLOCK", 0)'));
      assert.ok(source.includes('stat.S_ISREG(os.fstat(jpg_fd).st_mode)'));
      assert.ok(source.includes('"-f", "mjpeg"'));
      assert.ok(source.includes('os.chmod(tmp_webp, 0o644)'));

      const sizeIdx = source.indexOf('w, h = raw_im.size');
      const convertIdx = source.indexOf('im = raw_im.convert("RGBA")');
      assert.ok(sizeIdx > 0 && convertIdx > sizeIdx, 'dimension check must precede convert("RGBA")');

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
            'from PIL import Image',
            'with tempfile.TemporaryDirectory() as d:',
            '    mod.DEST_DIR = d',
            '    mod.MAX_IMAGE_DIMENSION = 16',
            '    src = Path(d) / "too_big.png"',
            '    Image.new("RGB", (32, 32), (10, 20, 30)).save(src)',
            '    try:',
            '        mod.draw_totem(str(src), "CB1101", 100, "CB1101")',
            '        raise AssertionError("expected ValueError for oversized image")',
            '    except ValueError as e:',
            '        assert "dimensions" in str(e).lower(), str(e)',
            '    print("OK")',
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

  describe('4. vite.config.ts — recursive deny globs, infra/db secret files, CORP/DNS headers & virtual/query manualChunks', () => {
    it('denies nested cert/key/db/log globs and extra secret/infra files without blocking src/ or data/', () => {
      const config = viteConfigFn({ mode: 'production', command: 'build' });
      const deny = config.server?.fs?.deny ?? [];
      for (const entry of [
        '**/*.{crt,pem,key}',
        '**/*.{p12,pfx,jks,keystore}',
        '**/*.{log,bak,swp}',
        '**/*.{sqlite,sqlite3,db}',
        '**/.config/gcloud/**',
        '**/.azure/**',
        '**/.terraform/**',
        '**/.envrc',
        '**/.pgpass',
        '**/.my.cnf',
        '**/.yarnrc*',
        '**/.pnpmrc',
        '**/.bunfig.toml',
        '**/pip.conf',
        '**/application_default_credentials.json',
        '**/*.{tfvars,tfvars.json}',
        '**/docker-compose*.{yml,yaml}',
        '**/compose*.{yml,yaml}',
        '**/*.dockerfile',
        '**/firebase-debug.log*',
        '**/firestore.indexes.json',
        '**/storage.rules',
        '**/database.rules.json',
      ]) {
        assert.ok(deny.includes(entry), `Expected server.fs.deny to include ${entry}`);
      }
      assert.equal(deny.includes('src/**'), false);
      assert.equal(deny.includes('data/**'), false);
      assert.equal(config.server?.headers?.['Cross-Origin-Resource-Policy'], 'same-origin');
      assert.equal(config.server?.headers?.['X-DNS-Prefetch-Control'], 'off');
      assert.equal(config.preview?.headers?.['Cross-Origin-Resource-Policy'], 'same-origin');
      assert.equal(config.preview?.headers?.['X-DNS-Prefetch-Control'], 'off');
    });

    it('ignores Rollup virtual modules and strips query/hash suffixes in manualChunks', () => {
      const config = viteConfigFn({ mode: 'production', command: 'build' });
      const output = config.build?.rollupOptions?.output;
      assert.ok(output && !Array.isArray(output));
      const split = output.manualChunks as (id: string) => string | undefined;
      assert.equal(split('\0/app/node_modules/react/index.js'), undefined);
      assert.equal(split('\0commonjsHelpers.js'), undefined);
      assert.equal(split('/app/src/App.tsx?fake=/node_modules/react/'), undefined);
      assert.equal(split('/app/src/App.tsx#/node_modules/leaflet/'), undefined);
      assert.equal(split('/app/node_modules/react/index.js?v=123'), 'vendor-react');
      assert.equal(split('/app/node_modules/leaflet/dist/leaflet.js#hash'), 'vendor-maps');
    });
  });
});
