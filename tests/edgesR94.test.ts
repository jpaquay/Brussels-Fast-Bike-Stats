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
  MAX_TIMEOUT_MS,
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

describe('[BFBS-HARDEN-R94] Deep audit: scripts/* & vite.config.ts edge-case hardening', () => {
  describe('1. scripts/audit_live_site.ts authority, bare-directive, HSTS & asset exposure edges', () => {
    it('rejects empty-credential authorities and trailing empty query/fragment delimiters in normalizeBaseUrl', () => {
      assert.throws(() => normalizeBaseUrl('https://@example.invalid'), /Credentials/i);
      assert.throws(() => normalizeBaseUrl('https://:@example.invalid/app'), /Credentials/i);
      assert.throws(() => normalizeBaseUrl('https://example.invalid?'), /query parameters or URL fragments/i);
      assert.throws(() => normalizeBaseUrl('https://example.invalid#'), /query parameters or URL fragments/i);
      assert.equal(normalizeBaseUrl('https://example.invalid:8443/sub/'), 'https://example.invalid:8443/sub');
    });

    it('rejects bare max-age/s-maxage directives without values and quoted immutable in isCacheControlSane', () => {
      assert.equal(isCacheControlSane('public, max-age', 3_600).ok, false);
      assert.equal(isCacheControlSane('s-maxage; public', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, max-age=60, s-maxage', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, "immutable"', 3_600).ok, false);
      assert.equal(isCacheControlSane('public, max-age=300, must-revalidate', 3_600).ok, true);
    });

    it('rejects empty-credential redirect authorities, bare HSTS max-age, and explicit JS/JSON 200 exposures', async () => {
      const routes = makeHealthyRoutes();
      routes['/'] = () =>
        new Response('<!doctype html><html></html>', {
          status: 200,
          headers: {
            'strict-transport-security': 'max-age=31536000; max-age',
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY',
            'content-security-policy': "default-src 'self'",
            'referrer-policy': 'strict-origin-when-cross-origin',
            'permissions-policy': 'camera=()',
          },
        });
      routes['/sw.js'] = () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://:@example.invalid/sw-next.js' },
        });
      routes['/server.cjs'] = () =>
        new Response('<!doctype html>/* misleading prefix */', {
          status: 200,
          headers: { 'content-type': 'application/javascript; charset=utf-8' },
        });
      routes['/server.cjs.map'] = () =>
        new Response('<html>{"version":3}</html>', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });

      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        timeoutMs: 2_000,
        fetchImpl: async (input) => {
          const p = new URL(String(input)).pathname;
          return routes[p]();
        },
      });

      assert.equal(report.checks.find((c) => c.id === 'home-hsts')?.passed, false);
      assert.match(report.checks.find((c) => c.id === 'sw-fetch')?.actual ?? '', /credentials/i);
      assert.equal(report.checks.find((c) => c.id === 'server-cjs-not-exposed')?.passed, false);
      assert.equal(report.checks.find((c) => c.id === 'server-cjs-map-not-exposed')?.passed, false);
    });

    it('clamps AbortSignal timeout budget to MAX_TIMEOUT_MS even under backward clock skew', async () => {
      const origNow = Date.now;
      const origTimeout = AbortSignal.timeout;
      const seenTimeouts: number[] = [];
      let callIdx = 0;

      Date.now = () => {
        callIdx += 1;
        // Jump clock far backwards after initial deadline calculation
        return callIdx <= 1 ? 1_000_000_000 : 1_000;
      };
      AbortSignal.timeout = ((ms: number) => {
        seenTimeouts.push(ms);
        return origTimeout.call(AbortSignal, ms);
      }) as typeof AbortSignal.timeout;

      try {
        const routes = makeHealthyRoutes();
        const report = await runLiveSiteAudit({
          baseUrl: 'https://example.invalid',
          timeoutMs: 2_000,
          fetchImpl: async (input) => routes[new URL(String(input)).pathname](),
        });
        assert.equal(report.passed, true);
        assert.ok(seenTimeouts.length > 0);
        assert.ok(seenTimeouts.every((ms) => ms > 0 && ms <= MAX_TIMEOUT_MS));
      } finally {
        Date.now = origNow;
        AbortSignal.timeout = origTimeout;
      }
    });
  });

  describe('2. scripts/downloadCounterPics.js & downloadJohndoePics.js IPv6/credential/content-length/symlink guards', () => {
    it('blocks Teredo (2001:0:*), Benchmarking (2001:2:*), full ORCHID ranges (2001:10-2f:*), RFC 9637 (3fff::/20), and empty-credential authorities', () => {
      const blocked = [
        'https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/img.jpg',
        'https://[2001:0000:4136::1]/img.jpg',
        'https://[2001:2::1]/img.jpg',
        'https://[2001:2:0:aab1::1]/img.jpg',
        'https://[2001:11::1]/img.jpg',
        'https://[2001:1f::1]/img.jpg',
        'https://[2001:21::1]/img.jpg',
        'https://[2001:2f::1]/img.jpg',
        'https://[3fff::1]/img.jpg',
        'https://[3fff:a0::1]/img.jpg',
        'https://[3fff:fff::1]/img.jpg',
        'https://@example.com/img.jpg',
        'https://:@example.com/img.jpg',
      ];
      for (const bad of blocked) {
        assert.throws(() => validateCounterUrl(bad), `downloadCounterPics must block ${bad}`);
        assert.throws(() => validateJohndoeUrl(bad), `downloadJohndoePics must block ${bad}`);
      }

      const allowed = [
        'https://[2001:4860:4860::8888]/img.jpg',
        'https://[3fff:1000::1]/img.jpg',
        'https://cdn.example.com/@channel/photo.jpg',
      ];
      for (const ok of allowed) {
        assert.equal(validateCounterUrl(ok), ok);
        assert.equal(validateJohndoeUrl(ok), ok);
      }
    });

    it('rejects oversized Content-Length before piping bytes and tears down response stream cleanly', async () => {
      const mockFs1 = makeMockFs();
      let res1: MockRes | null = null;
      await assert.rejects(
        downloadFile(
          'https://example.com/huge.jpg',
          '/tmp/r94-huge.jpg',
          {
            get: (_url: string, cb: any) => {
              res1 = new MockRes(200, { 'content-length': String(30 * 1024 * 1024) });
              cb(res1);
              return new MockReq();
            },
          } as any,
          mockFs1.fsImpl as any,
        ),
        /maximum allowed size/i,
      );
      assert.equal(res1?.resumed, true);
      assert.equal(res1?.unpiped, true);
      assert.equal(res1?.destroyed, true);
      assert.equal(mockFs1.unlinked.length, 1);

      const mockFs2 = makeMockFs();
      let res2: MockRes | null = null;
      await assert.rejects(
        downloadWebp(
          'CB1101',
          {
            get: (_url: string, _opts: any, cb: any) => {
              res2 = new MockRes(200, { 'content-length': [String(26 * 1024 * 1024)] });
              cb(res2);
              return new MockReq();
            },
          } as any,
          mockFs2.fsImpl as any,
          '/tmp',
        ),
        /maximum allowed size/i,
      );
      assert.equal(res2?.resumed, true);
      assert.equal(res2?.unpiped, true);
      assert.equal(res2?.destroyed, true);
      assert.equal(mockFs2.unlinked.length, 1);
    });

    it('stops immediately at MAX_REDIRECTS=5 without creating an extra WriteStream for hop 6', async () => {
      const mockFs = makeMockFs();
      let reqCount = 0;
      await assert.rejects(
        downloadFile(
          'https://example.com/start.jpg',
          '/tmp/r94-hop.jpg',
          {
            get: (_url: string, cb: any) => {
              reqCount += 1;
              cb(new MockRes(302, { location: `https://example.com/hop-${reqCount}.jpg` }));
              return new MockReq();
            },
          } as any,
          mockFs.fsImpl as any,
          5,
        ),
        /Exceeded maximum redirect depth \(5\)/,
      );
      assert.equal(reqCount, 1);
      assert.equal(mockFs.getCreateCalls(), 1);
      assert.equal(mockFs.unlinked.length, 1);
    });

    it('refuses intra-directory symlink overwrite in downloadWebp when lstatSync reports a symlink', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfbs-r94-sym-'));
      const realTarget = path.join(tmpDir, 'CEK31.webp');
      const linkPath = path.join(tmpDir, 'CB1101.webp');
      fs.writeFileSync(realTarget, 'preserve-me');
      fs.symlinkSync(realTarget, linkPath);

      try {
        await assert.rejects(
          downloadWebp(
            'CB1101',
            {
              get: () => {
                throw new Error('must not issue network request');
              },
            } as any,
            fs,
            tmpDir,
          ),
          /symlink/i,
        );
        assert.equal(fs.readFileSync(realTarget, 'utf-8'), 'preserve-me');
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('3. scripts/addMockCounterTotems.py symlink overwrite, ffmpeg protocol whitelist & whitespace args', () => {
    it('enforces symlink refusal, local-file ffmpeg protocol_whitelist, -nostdin, and dimension guard', () => {
      const scriptPath = path.resolve(process.cwd(), 'scripts', 'addMockCounterTotems.py');
      const source = fs.readFileSync(scriptPath, 'utf-8');
      assert.ok(source.includes('os.path.islink(candidate_jpg) or os.path.islink(candidate_webp)'));
      assert.ok(source.includes('"-nostdin"'));
      assert.ok(source.includes('"-protocol_whitelist", "file"'));
      assert.ok(source.includes('if w <= 0 or h <= 0:'));

      const pyCheck = spawnSync(
        'python3',
        [
          '-c',
          [
            'import importlib.util, os, sys, tempfile',
            'from pathlib import Path',
            'spec = importlib.util.spec_from_file_location("totems", sys.argv[1])',
            'mod = importlib.util.module_from_spec(spec)',
            'spec.loader.exec_module(mod)',
            'with tempfile.TemporaryDirectory() as d:',
            '    mod.DEST_DIR = d',
            '    src = Path(d) / "src.png"',
            '    from PIL import Image',
            '    Image.new("RGB", (64, 64), (10, 20, 30)).save(src)',
            '    victim = Path(d) / "victim.jpg"',
            '    victim.write_bytes(b"keep")',
            '    os.symlink(victim, Path(d) / "CB1101.jpg")',
            '    try:',
            '        mod.draw_totem(str(src), "CB1101", 100, "CB1101")',
            '        raise AssertionError("expected ValueError for symlink destination")',
            '    except ValueError as e:',
            '        assert "symlink" in str(e).lower(), str(e)',
            '    assert victim.read_bytes() == b"keep"',
            '    # Also verify non-symlink happy path only if ffmpeg present',
            '    print("OK")',
          ].join('\n'),
          scriptPath,
        ],
        { encoding: 'utf-8' },
      );
      if (!pyCheck.error) {
        if (pyCheck.status !== 0 && /No module named 'PIL'/.test(pyCheck.stderr || '')) {
          // PIL unavailable in minimal environments; static assertions above still ran
          return;
        }
        assert.equal(pyCheck.status, 0, pyCheck.stderr || pyCheck.stdout);
        assert.match(pyCheck.stdout, /OK/);
      }
    });

    it('rejects whitespace-only --cb1101 / --cek31 CLI arguments cleanly', () => {
      const scriptPath = path.resolve(process.cwd(), 'scripts', 'addMockCounterTotems.py');
      const res = spawnSync('python3', [scriptPath, '--cb1101', '   ', '--cek31', ''], {
        encoding: 'utf-8',
      });
      if (!res.error && !/No module named 'PIL'/.test(res.stderr || '')) {
        assert.equal(res.status, 2);
      }
    });
  });

  describe('4. vite.config.ts server.cors, expanded fs.deny & preview header hardening', () => {
    it('disables dev server CORS, denies repo/secret/doc artifacts without blocking src/data, and sets X-Permitted-Cross-Domain-Policies', () => {
      const config = viteConfigFn({ mode: 'production', command: 'build' });
      assert.equal(config.server?.cors, false);
      const deny = config.server?.fs?.deny ?? [];
      for (const entry of [
        '.npmrc',
        'server.js',
        'Dockerfile',
        '.dockerignore',
        'AGENTS.md',
        'CLAUDE.md',
        'GEMINI.md',
        'docs/**',
      ]) {
        assert.ok(deny.includes(entry), `Expected server.fs.deny to include ${entry}`);
      }
      assert.equal(deny.includes('data/**'), false);
      assert.equal(config.preview?.headers?.['X-Permitted-Cross-Domain-Policies'], 'none');
    });
  });
});
