import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  formatTextReport,
  runLiveSiteAudit,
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
import viteConfigFn from '../vite.config.ts';

class MockResponse extends EventEmitter {
  complete = true;
  resumed = false;
  destroyed = false;
  constructor(
    public statusCode: number,
    public headers: Record<string, string | string[]> = {},
  ) {
    super();
  }
  resume() {
    this.resumed = true;
  }
  unpipe() {}
  destroy() {
    this.destroyed = true;
  }
  pipe(dest: any) {
    process.nextTick(() => {
      dest.end();
    });
    return dest;
  }
}

class MockClientRequest extends EventEmitter {
  destroyed = false;
  constructor(
    private res: MockResponse | null,
    private err?: Error,
  ) {
    super();
    process.nextTick(() => {
      if (this.err) {
        this.emit('error', this.err);
      } else if (this.res) {
        this.emit('response', this.res);
      }
    });
  }
  setTimeout(_ms: number, _cb: () => void) {
    return this;
  }
  destroy() {
    this.destroyed = true;
  }
}

function createMockFs(opts?: {
  lstatResult?: {
    isSymbolicLink: () => boolean;
    isDirectory?: () => boolean;
    isFile?: () => boolean;
  };
}) {
  let unlinked = 0;
  return {
    get unlinked() {
      return unlinked;
    },
    fsImpl: {
      constants: fs.constants,
      lstatSync: () => {
        if (opts?.lstatResult) return opts.lstatResult;
        const err = new Error('ENOENT') as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        throw err;
      },
      createWriteStream: () => {
        const stream = new EventEmitter() as any;
        stream.write = () => true;
        stream.end = (cb?: () => void) => {
          if (typeof cb === 'function') cb();
          stream.emit('finish');
        };
        stream.close = (cb?: (err?: Error) => void) => {
          if (typeof cb === 'function') cb();
        };
        return stream;
      },
      unlink: (_dest: string, cb?: () => void) => {
        unlinked++;
        if (typeof cb === 'function') cb();
      },
    },
  };
}

function createHealthyRoutes(overrides: Record<string, Response | (() => Response)> = {}): typeof fetch {
  return (async (input: string | URL | Request) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(urlStr).pathname;
    if (overrides[pathname]) {
      const entry = overrides[pathname];
      return typeof entry === 'function' ? entry() : entry.clone();
    }
    if (pathname === '/') {
      return new Response('<!doctype html><html><body>ok</body></html>', {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'content-security-policy': "default-src 'self'",
          'referrer-policy': 'strict-origin-when-cross-origin',
          'permissions-policy': 'camera=()',
        },
      });
    }
    if (pathname === '/api/healthz') {
      return new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }
    if (pathname === '/nd-analytics.js' || pathname === '/sw.js') {
      return new Response('/* ok */', {
        status: 200,
        headers: { 'cache-control': 'no-cache' },
      });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;
}

describe('[BFBS-HARDEN-R109] Deep audit: scripts/* & vite.config.ts SSRF/redirect/deny edges', () => {
  describe('1. scripts/audit_live_site.ts — HSTS quoted-value spoof, duplicate MIME, empty x-powered-by & ANSI sanitization', () => {
    it('rejects HSTS headers where max-age is spoofed inside an unrelated quoted value, unbalanced quote, or space-delimited token', async () => {
      const badHstsValues = [
        'foo="x max-age=31536000 y"',
        'foo="max-age=31536000"',
        'foo=bar max-age=31536000',
        'max-age="31536000',
        'max-age=31536000; foo="x max-age=0 y"',
      ];
      for (const badHsts of badHstsValues) {
        const report = await runLiveSiteAudit({
          baseUrl: 'https://example.invalid',
          fetchImpl: createHealthyRoutes({
            '/': () =>
              new Response('<!doctype html><html></html>', {
                status: 200,
                headers: {
                  'content-type': 'text/html; charset=utf-8',
                  'strict-transport-security': badHsts,
                  'x-content-type-options': 'nosniff',
                  'x-frame-options': 'DENY',
                  'content-security-policy': "default-src 'self'",
                  'referrer-policy': 'strict-origin-when-cross-origin',
                  'permissions-policy': 'camera=()',
                },
              }),
          }),
        });
        const check = report.checks.find((c) => c.id === 'home-hsts');
        assert.ok(check);
        assert.equal(check.passed, false, `Expected HSTS failure for: ${badHsts}`);
      }

      // Valid quoted max-age with another quoted parameter (including escaped quote) stays valid
      const validReport = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        fetchImpl: createHealthyRoutes({
          '/': () =>
            new Response('<!doctype html><html></html>', {
              status: 200,
              headers: {
                'content-type': 'text/html; charset=utf-8',
                'strict-transport-security': 'max-age="31536000"; note="a\\"b"; includeSubDomains',
                'x-content-type-options': 'nosniff',
                'x-frame-options': 'DENY',
                'content-security-policy': "default-src 'self'",
                'referrer-policy': 'strict-origin-when-cross-origin',
                'permissions-policy': 'camera=()',
              },
            }),
        }),
      });
      assert.equal(validReport.checks.find((c) => c.id === 'home-hsts')?.passed, true);
    });

    it('detects empty x-powered-by header presence and flags x-source-map / comma-joined duplicate Content-Type exposures', async () => {
      const report = await runLiveSiteAudit({
        baseUrl: 'https://example.invalid',
        fetchImpl: createHealthyRoutes({
          '/': () =>
            new Response('<!doctype html><html></html>', {
              status: 200,
              headers: {
                'content-type': 'text/html; charset=utf-8',
                'strict-transport-security': 'max-age=31536000',
                'x-content-type-options': 'nosniff',
                'x-frame-options': 'DENY',
                'content-security-policy': "default-src 'self'",
                'referrer-policy': 'strict-origin-when-cross-origin',
                'permissions-policy': 'camera=()',
                'x-powered-by': '',
              },
            }),
          '/api/healthz': () =>
            new Response('<html>fallback</html>', {
              status: 200,
              headers: {
                'content-type': 'application/octet-stream, text/html; charset=utf-8',
              },
            }),
          '/server.cjs': () =>
            new Response('<!doctype html>/* bundle */', {
              status: 200,
              headers: {
                'content-type': 'text/html, application/javascript',
              },
            }),
          '/server.cjs.map': () =>
            new Response('<!doctype html>{"version":3}', {
              status: 200,
              headers: {
                'content-type': 'application/x-source-map',
              },
            }),
        }),
      });

      const homePoweredBy = report.checks.find((c) => c.id === 'home-no-x-powered-by');
      assert.equal(homePoweredBy?.passed, false);
      assert.match(homePoweredBy?.actual ?? '', /\(empty\)/);

      const healthzCt = report.checks.find((c) => c.id === 'healthz-content-type-json');
      assert.equal(healthzCt?.passed, false);
      assert.match(healthzCt?.actual ?? '', /SPA HTML fallback/i);

      assert.equal(report.checks.find((c) => c.id === 'server-cjs-not-exposed')?.passed, false);
      assert.equal(report.checks.find((c) => c.id === 'server-cjs-map-not-exposed')?.passed, false);
    });

    it('sanitizes C0/C1 control characters and ANSI escape sequences in formatTextReport', () => {
      const report: AuditReport = {
        baseUrl: 'https://example.invalid/\x1b[31mred',
        auditedAt: '2026-01-01T00:00:00.000Z',
        timeoutMs: 5000,
        passed: false,
        summary: { total: 1, passed: 0, failed: 1 },
        checks: [
          {
            id: 'home-no-x-powered-by',
            endpoint: '/',
            description: 'No x-powered-by\x1b]0;spoof\x07',
            passed: false,
            expected: 'header absent',
            actual: 'leaked: "\x1b[2J\x9b31mExpress\r\n[PASS] fake"',
          },
        ],
      };
      const text = formatTextReport(report);
      assert.equal(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(text), false);
      assert.equal(text.includes('\x1b'), false);
    });
  });

  describe('2. scripts/downloadCounterPics.js & downloadJohndoePics.js — loopback aliases, cloud metadata, port guard, non-regular file & UTF-8 byte cap', () => {
    it('blocks ip6-localhost, ip6-loopback, cloud metadata aliases, RFC 9374 (2001:30::/28), and non-default HTTPS ports', () => {
      const blocked = [
        'https://ip6-localhost/a.jpg',
        'https://ip6-localhost./a.jpg',
        'https://ip6-loopback/a.jpg',
        'https://metadata.aws/latest/meta-data/',
        'https://metadata.azure.com/metadata/instance',
        'https://[2001:30::1]/a.jpg',
        'https://[2001:3f:ffff::1]/a.jpg',
        'https://cdn.example.com:0/a.jpg',
        'https://cdn.example.com:22/a.jpg',
        'https://cdn.example.com:6379/a.jpg',
        'https://cdn.example.com:8443/a.jpg',
      ];
      for (const bad of blocked) {
        assert.throws(() => validateCounterUrl(bad), `downloadCounterPics must block ${bad}`);
        assert.throws(() => validateJohndoeUrl(bad), `downloadJohndoePics must block ${bad}`);
      }

      // Default HTTPS port 443 normalizes cleanly and stays allowed
      assert.equal(validateCounterUrl('https://cdn.example.com:443/a.jpg'), 'https://cdn.example.com/a.jpg');
      assert.equal(validateJohndoeUrl('https://cdn.example.com:443/a.webp'), 'https://cdn.example.com/a.webp');
    });

    it('refuses non-regular destination files (FIFO/socket/device) before opening write stream or network', async () => {
      let networkCalls = 0;
      const countingHttps = {
        get: () => {
          networkCalls++;
          throw new Error('should not be called');
        },
      };
      const fifoFs = createMockFs({
        lstatResult: {
          isSymbolicLink: () => false,
          isDirectory: () => false,
          isFile: () => false,
        },
      });

      await assert.rejects(
        downloadFile('https://cdn.example.com/a.jpg', path.join(os.tmpdir(), 'r109-fifo.jpg'), countingHttps as any, fifoFs.fsImpl as any),
        /non-regular file/i,
      );
      await assert.rejects(
        downloadWebp('CB1101', countingHttps as any, fifoFs.fsImpl as any, os.tmpdir()),
        /non-regular file/i,
      );
      assert.equal(networkCalls, 0);
    });

    it('counts UTF-8 bytes rather than UTF-16 code units for non-Buffer string response chunks', async () => {
      // Each 4-byte emoji has string.length === 2, Buffer.byteLength === 4.
      // 9M emojis = 18M UTF-16 units (< 25MB limit) but 36M UTF-8 bytes (> 25MB limit).
      const bigMultiByteChunk = '\u{1F6B2}'.repeat(9 * 1024 * 1024);
      assert.ok(bigMultiByteChunk.length < 25 * 1024 * 1024);
      assert.ok(Buffer.byteLength(bigMultiByteChunk, 'utf8') > 25 * 1024 * 1024);

      const mockCounterHttps = {
        get: (_url: string, cb: any) => {
          const res = new MockResponse(200);
          res.pipe = (dest: any) => {
            process.nextTick(() => {
              res.emit('data', bigMultiByteChunk);
              dest.end?.();
            });
            return dest;
          };
          cb(res);
          return new MockClientRequest(res);
        },
      };
      const mockJohndoeHttps = {
        get: (_url: string, _opts: any, cb: any) => {
          const res = new MockResponse(200);
          res.pipe = (dest: any) => {
            process.nextTick(() => {
              res.emit('data', bigMultiByteChunk);
              dest.end?.();
            });
            return dest;
          };
          cb(res);
          return new MockClientRequest(res);
        },
      };

      const fsCounter = createMockFs();
      await assert.rejects(
        downloadFile('https://cdn.example.com/a.jpg', path.join(os.tmpdir(), 'r109-utf8.jpg'), mockCounterHttps as any, fsCounter.fsImpl as any),
        /maximum allowed size/i,
      );
      assert.equal(fsCounter.unlinked, 1);

      const fsJohndoe = createMockFs();
      await assert.rejects(
        downloadWebp('CB1101', mockJohndoeHttps as any, fsJohndoe.fsImpl as any, os.tmpdir()),
        /maximum allowed size/i,
      );
      assert.equal(fsJohndoe.unlinked, 1);
    });
  });

  describe('3. scripts/addMockCounterTotems.py — Windows reserved names, null-byte img_path, lstat regular-file guard & atomic ffmpeg replace', () => {
    it('enforces reserved-name rejection, null-byte path rejection, lstat S_ISREG, explicit -f webp, and atomic os.replace', () => {
      const scriptPath = path.resolve(process.cwd(), 'scripts', 'addMockCounterTotems.py');
      const source = fs.readFileSync(scriptPath, 'utf-8');
      assert.ok(source.includes('WINDOWS_RESERVED_NAMES'));
      assert.ok(source.includes('stat.S_ISREG(st.st_mode)'));
      assert.ok(source.includes('tempfile.mkstemp'));
      assert.ok(source.includes('"-f",'));
      assert.ok(source.includes('os.replace(tmp_webp, dest_webp)'));
      assert.ok(source.includes('os.close(jpg_fd)'));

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
            'for bad in ["CON", "con", "PRN", "AUX", "NUL", "COM1", "LPT9"]:',
            '    try:',
            '        mod.draw_totem("/nonexistent.png", "CB1101", 100, bad)',
            '        raise AssertionError(f"expected ValueError for {bad!r}")',
            '    except ValueError:',
            '        pass',
            'try:',
            '    mod.draw_totem("/tmp/bad\\x00.png", "CB1101", 100, "CB1101")',
            '    raise AssertionError("expected ValueError for null byte in img_path")',
            'except ValueError:',
            '    pass',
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

  describe('4. vite.config.ts — nested secret dotfiles, SSH keys, kube/docker/gnupg & data/cache deny rules', () => {
    it('denies nested .env/.npmrc, *.env, container/gpg/web-auth dotfiles, SSH private keys, and data/cache/** without blocking data/**', () => {
      const config = viteConfigFn({ mode: 'production', command: 'build' });
      const deny = config.server?.fs?.deny ?? [];
      for (const entry of [
        '**/.env',
        '**/.env.*',
        '**/*.env',
        '**/.npmrc',
        '**/.kube/**',
        '**/.docker/**',
        '**/.gnupg/**',
        '**/.htpasswd',
        '**/.htaccess',
        '**/id_rsa*',
        '**/id_ed25519*',
        '**/id_ecdsa*',
        '**/id_dsa*',
        'data/cache/**',
      ]) {
        assert.ok(deny.includes(entry), `Expected server.fs.deny to include ${entry}`);
      }
      assert.equal(deny.includes('data/**'), false);
      assert.equal(config.server?.fs?.strict, true);
      assert.equal(config.server?.cors, false);
      assert.equal(config.preview?.cors, false);
      assert.notEqual(config.server?.allowedHosts, true);
    });
  });
});
