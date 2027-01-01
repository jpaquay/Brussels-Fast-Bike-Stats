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
  destroy() {
    this.destroyed = true;
  }
  setTimeout() {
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
  const createArgs: Array<{ dest: string; opts: unknown }> = [];
  const fsImpl = {
    createWriteStream: (dest: string, opts?: unknown) => {
      createArgs.push({ dest, opts });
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
  return { fsImpl, unlinked, createArgs };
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

describe('[BFBS-HARDEN-R104] Deep audit: scripts/* & vite.config.ts SSRF/redirect/deny edges', () => {
  describe('1. scripts/audit_live_site.ts multi-slash credential URLs, quoted-key directives & MIME anchoring', () => {
    it('rejects multi-slash, single-slash, and zero-slash empty-credential URLs in normalizeBaseUrl and redirects', async () => {
      const badBaseUrls = [
        'https:///@example.invalid',
        'https:///:@example.invalid',
        'https:/@example.invalid',
        'https:@example.invalid',
        '///@example.invalid',
      ];
      for (const bad of badBaseUrls) {
        assert.throws(() => normalizeBaseUrl(bad), /Credentials/i, `normalizeBaseUrl must reject ${bad}`);
      }
      assert.equal(normalizeBaseUrl('https://example.invalid/@channel/'), 'https://example.invalid/@channel');

      const routes = makeHealthyRoutes();
      routes['/sw.js'] = () =>
        new Response(null, {
          status: 302,
          headers: { location: '///@example.invalid/sw-next.js' },
        });
      routes['/nd-analytics.js'] = () =>
        new Response(null, {
          status: 307,
          headers: { location: 'https:/@example.invalid/nd-next.js' },
        });
      routes['/server.cjs'] = () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https:///@example.invalid/c.js' },
        });
      routes['/server.cjs.map'] = () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https:@example.invalid/c.map' },
        });

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        timeoutMs: 2_000,
        fetchImpl: async (input) => routes[new URL(String(input)).pathname](),
      });

      assert.match(report.checks.find((c) => c.id === 'sw-fetch')?.actual ?? '', /credentials/i);
      assert.match(report.checks.find((c) => c.id === 'nd-analytics-fetch')?.actual ?? '', /credentials/i);
      assert.match(report.checks.find((c) => c.id === 'server-cjs-not-exposed')?.actual ?? '', /credentials/i);
      assert.match(report.checks.find((c) => c.id === 'server-cjs-map-not-exposed')?.actual ?? '', /credentials/i);
    });

    it('rejects quoted-key max-age/s-maxage with values in Cache-Control and HSTS', async () => {
      assert.equal(isCacheControlSane('public, "max-age"=999999', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, "s-maxage"=999999', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, max-age=300, "max-age"=0', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, max-age="300", must-revalidate', 3_600).ok, true);

      for (const hstsValue of ['"max-age"=31536000', 'max-age=31536000; "max-age"=0']) {
        const routes = makeHealthyRoutes();
        routes['/'] = () =>
          new Response('<!doctype html><html></html>', {
            status: 200,
            headers: {
              'strict-transport-security': hstsValue,
              'x-content-type-options': 'nosniff',
              'x-frame-options': 'DENY',
              'content-security-policy': "default-src 'self'",
              'referrer-policy': 'strict-origin-when-cross-origin',
              'permissions-policy': 'camera=()',
            },
          });
        const report = await runLiveSiteAudit({
          baseUrl: 'https://example.invalid',
          timeoutMs: 2_000,
          fetchImpl: async (input) => routes[new URL(String(input)).pathname](),
        });
        assert.equal(
          report.checks.find((c) => c.id === 'home-hsts')?.passed,
          false,
          `Expected HSTS "${hstsValue}" to fail`,
        );
      }
    });

    it('flags parameter-spoofed text/html and text/json / application/source-map exposures on backend artifacts', async () => {
      const routes = makeHealthyRoutes();
      routes['/server.cjs'] = () =>
        new Response('/* <tag> */ module.exports = {};', {
          status: 200,
          headers: { 'content-type': 'text/plain; note=text/html' },
        });
      routes['/server.cjs.map'] = () =>
        new Response('<!doctype html>{"version":3}', {
          status: 200,
          headers: { 'content-type': 'application/source-map; charset=utf-8' },
        });

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        timeoutMs: 2_000,
        fetchImpl: async (input) => routes[new URL(String(input)).pathname](),
      });

      assert.equal(report.checks.find((c) => c.id === 'server-cjs-not-exposed')?.passed, false);
      assert.equal(report.checks.find((c) => c.id === 'server-cjs-map-not-exposed')?.passed, false);

      routes['/server.cjs'] = () =>
        new Response('<!doctype html>module.exports = {};', {
          status: 200,
          headers: { 'content-type': 'application/node' },
        });
      routes['/server.cjs.map'] = () =>
        new Response('<html>{"version":3}</html>', {
          status: 200,
          headers: { 'content-type': 'text/json; charset=utf-8' },
        });

      const report2 = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        timeoutMs: 2_000,
        fetchImpl: async (input) => routes[new URL(String(input)).pathname](),
      });
      assert.equal(report2.checks.find((c) => c.id === 'server-cjs-not-exposed')?.passed, false);
      assert.equal(report2.checks.find((c) => c.id === 'server-cjs-map-not-exposed')?.passed, false);
    });
  });

  describe('2. scripts/downloadCounterPics.js & downloadJohndoePics.js slash-creds, IETF IPv6, k8s DNS, mixed-case CL, dir refusal & O_NOFOLLOW', () => {
    it('blocks malformed-slash credential bypasses, full 2001:0000::/23, and Kubernetes internal hosts', () => {
      const relativeBlocked = ['///@example.com/img.jpg', 'https:/@example.com/img.jpg'];
      for (const rel of relativeBlocked) {
        assert.throws(() => validateCounterUrl(rel, 'https://example.com/start.jpg'), /credentials/i);
        assert.throws(() => validateJohndoeUrl(rel, 'https://example.com/start.jpg'), /credentials/i);
      }

      const absoluteBlocked = [
        'https:///@example.com/img.jpg',
        'https:///:@example.com/img.jpg',
        'https:/@example.com/img.jpg',
        'https:@example.com/img.jpg',
        'https://[2001:1::1]/img.jpg',
        'https://[2001:4:112::1]/img.jpg',
        'https://[2001:a::1]/img.jpg',
        'https://[2001:1ff::1]/img.jpg',
        'https://kubernetes/api/v1/',
        'https://kubernetes.default/api/v1/',
        'https://backend.default.svc/img.jpg',
      ];
      for (const bad of absoluteBlocked) {
        assert.throws(() => validateCounterUrl(bad), `downloadCounterPics must block ${bad}`);
        assert.throws(() => validateJohndoeUrl(bad), `downloadJohndoePics must block ${bad}`);
      }

      const allowed = [
        'https://cdn.example.com/@channel/img.jpg',
        'https://[2001:200::1]/img.jpg',
        'https://[2001:4860:4860::8888]/img.jpg',
      ];
      for (const ok of allowed) {
        assert.equal(validateCounterUrl(ok), ok);
        assert.equal(validateJohndoeUrl(ok), ok);
      }
      assert.equal(
        validateCounterUrl('/@channel/img.jpg', 'https://cdn.example.com/base/'),
        'https://cdn.example.com/@channel/img.jpg',
      );
    });

    it('rejects mixed-case conflicting or oversized Content-Length headers in both downloaders', async () => {
      const mixedCases = [
        {
          headers: { 'content-length': '100', 'Content-Length': '200' },
          match: /conflicting/i,
        },
        {
          headers: { 'Content-Length': String(30 * 1024 * 1024) },
          match: /maximum allowed size/i,
        },
      ];

      for (const tc of mixedCases) {
        const fs1 = makeMockFs();
        await assert.rejects(
          downloadFile(
            'https://example.com/photo.jpg',
            '/tmp/r104-mixed-cl.jpg',
            {
              get: (_u: string, cb: any) => {
                cb(new MockRes(200, tc.headers));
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
                cb(new MockRes(200, tc.headers));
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

    it('refuses directory destinations and passes atomic O_NOFOLLOW flags when fs.constants supports them', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfbs-r104-dir-'));
      const subDirAsFile = path.join(tmpDir, 'CB1101.webp');
      fs.mkdirSync(subDirAsFile);

      try {
        const noopHttps = {
          get: () => {
            throw new Error('must not issue network request');
          },
        };
        await assert.rejects(
          downloadFile('https://example.com/photo.jpg', subDirAsFile, noopHttps as any, fs),
          /directory/i,
        );
        await assert.rejects(
          downloadWebp('CB1101', noopHttps as any, fs, tmpDir),
          /directory/i,
        );
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }

      const constants = { O_WRONLY: 1, O_CREAT: 64, O_TRUNC: 512, O_NOFOLLOW: 131072 };
      const expectedFlags =
        constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW;

      const fs1 = makeMockFs({ constants });
      await downloadFile(
        'https://example.com/ok.jpg',
        '/tmp/r104-nofollow.jpg',
        {
          get: (_u: string, cb: any) => {
            cb(new MockRes(200));
            return new MockReq();
          },
        } as any,
        fs1.fsImpl as any,
      );
      assert.deepEqual(fs1.createArgs[0]?.opts, { flags: expectedFlags });

      const fs2 = makeMockFs({ constants });
      await downloadWebp(
        'CB1101',
        {
          get: (_u: string, _opts: any, cb: any) => {
            cb(new MockRes(200));
            return new MockReq();
          },
        } as any,
        fs2.fsImpl as any,
        '/tmp',
      );
      assert.deepEqual(fs2.createArgs[0]?.opts, { flags: expectedFlags });
    });
  });

  describe('3. scripts/addMockCounterTotems.py leading-dash output names & JPG save cleanup', () => {
    it('disallows leading dash/underscore output names, cleans up dest_jpg on save failure, and compiles cleanly', () => {
      const scriptPath = path.resolve(process.cwd(), 'scripts', 'addMockCounterTotems.py');
      const source = fs.readFileSync(scriptPath, 'utf-8');
      assert.ok(source.includes('out_name.startswith(("-", "_"))'));
      assert.ok(source.includes('os.unlink(dest_jpg)'));

      const compileRes = spawnSync('python3', ['-m', 'py_compile', scriptPath], { encoding: 'utf-8' });
      if (!compileRes.error) {
        assert.equal(compileRes.status, 0, compileRes.stderr || compileRes.stdout);
      }

      const pyCheck = spawnSync(
        'python3',
        [
          '-c',
          [
            'import importlib.util, sys',
            'spec = importlib.util.spec_from_file_location("totems", sys.argv[1])',
            'mod = importlib.util.module_from_spec(spec)',
            'spec.loader.exec_module(mod)',
            'for bad in ["-CB1101", "--help", "_CB1101", ""]:',
            '    try:',
            '        mod.draw_totem("/nonexistent.png", "CB1101", 100, bad)',
            '        raise AssertionError(f"expected ValueError for {bad!r}")',
            '    except ValueError:',
            '        pass',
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

  describe('4. vite.config.ts expanded fs.deny & host-check safety', () => {
    it('denies cloud/ssh/credential/state dotfiles and server.mts/cts without blocking src/data or enabling allowedHosts', () => {
      const config = viteConfigFn({ mode: 'production', command: 'build' });
      const deny = config.server?.fs?.deny ?? [];
      for (const entry of [
        '**/.aws/**',
        '**/.ssh/**',
        '**/.netrc',
        '**/.pypirc',
        '**/service-account*.json',
        '**/credentials.json',
        '**/*.{tfstate,tfstate.backup}',
        'server.mts',
        'server.cts',
      ]) {
        assert.ok(deny.includes(entry), `Expected server.fs.deny to include ${entry}`);
      }
      assert.equal(deny.includes('data/**'), false);
      assert.notEqual(config.server?.allowedHosts, true);
    });
  });
});
