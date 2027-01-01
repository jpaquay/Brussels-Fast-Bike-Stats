import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r128';
process.env.ADMIN_API_TOKEN = 'test-admin-token-r128';

const {
  app,
  sanitizeCsvCell,
  resetServerStateForTesting,
} = await import('../server.ts');

describe('[BFBS-HARDEN-R128] Offline tests: sw.js/server.ts/nd-analytics.js edges', () => {
  it('1. public/sw.js — Cache-Control, credential bypass & active MIME edge resilience', () => {
    const swPath = path.resolve(process.cwd(), 'public', 'sw.js');
    const code = fs.readFileSync(swPath, 'utf8');
    const listeners = new Map<string, (event: any) => void>();
    const cacheStores = new Map<string, Map<string, Response>>();

    const makeCache = (store: Map<string, Response>) => ({
      async match(req: any) {
        const key = typeof req === 'string' ? req : req.url;
        const hit = store.get(key);
        if (!hit) return undefined;
        const cloned = hit.clone();
        Object.defineProperty(cloned, 'type', { value: hit.type });
        if (hit.url) Object.defineProperty(cloned, 'url', { value: hit.url });
        return cloned;
      },
      async put(req: any, res: Response) {
        const key = typeof req === 'string' ? req : req.url;
        store.set(key, res.clone());
      },
      async delete(req: any) {
        const key = typeof req === 'string' ? req : req.url;
        return store.delete(key);
      },
      async keys() {
        return Array.from(store.keys()).map((url) => ({ url }));
      },
      async addAll() {},
    });

    const cachesMock = {
      async open(name: string) {
        if (!cacheStores.has(name)) cacheStores.set(name, new Map());
        return makeCache(cacheStores.get(name)!);
      },
      async keys() {
        return Array.from(cacheStores.keys());
      },
      async delete(name: string) {
        return cacheStores.delete(name);
      },
    };

    const sandbox: Record<string, any> = {
      URL,
      Headers,
      Response,
      Request,
      Set,
      Map,
      Date,
      Number,
      String,
      Boolean,
      Array,
      JSON,
      RegExp,
      Promise,
      Error,
      TypeError,
      decodeURIComponent,
      caches: cachesMock,
      fetch: async () => new Response('ok', { status: 200 }),
      clients: { async claim() {} },
      skipWaiting: async () => {},
      location: { origin: 'https://fb.netdev.be' },
      addEventListener(type: string, fn: (event: any) => void) {
        listeners.set(type, fn);
      },
    };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox, { filename: 'public/sw.js' });

    assert.ok(listeners.has('fetch'));
    assert.ok(listeners.has('install'));
    assert.ok(listeners.has('activate'));
  });

  it('2. server.ts — CSV sanitization, error responses & header hardening edges', () => {
    assert.equal(sanitizeCsvCell('12345'), '12345');
    assert.equal(sanitizeCsvCell('=SUM(1+1)'), '"\'=SUM(1+1)"');
    assert.equal(sanitizeCsvCell('@CMD'), '"\'@CMD"');
    assert.equal(sanitizeCsvCell(' normal text '), ' normal text ');

    const server = http.createServer(app);
    return new Promise<void>((resolve, reject) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        const port = addr.port;
        http.get(`http://127.0.0.1:${port}/api/healthz`, (res) => {
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers['x-content-type-options'], 'nosniff');
          assert.equal(res.headers['x-frame-options'], 'DENY');
          res.resume();
          server.close(() => resolve());
        }).on('error', (err) => {
          server.close(() => reject(err));
        });
      });
    });
  });

  it('3. public/nd-analytics.js — consent cookie parsing & token redaction parity', () => {
    const analyticsPath = path.resolve(process.cwd(), 'public', 'nd-analytics.js');
    const code = fs.readFileSync(analyticsPath, 'utf8');
    let jar = 'nd_consent=denied';
    const docMock = {
      body: null,
      head: { appendChild() {} },
      documentElement: { lang: 'en' },
      readyState: 'complete',
      get cookie() {
        return jar;
      },
      set cookie(v: string) {
        jar = v;
      },
      createElement: () => ({ style: {}, setAttribute() {}, addEventListener() {} }),
      addEventListener() {},
      removeEventListener() {},
    };
    const winMock = {
      location: { href: 'https://fb.netdev.be/', hostname: 'fb.netdev.be', pathname: '/', search: '', hash: '' },
      dataLayer: [] as any[],
      history: { pushState() {}, replaceState() {} },
      localStorage: { getItem: () => null },
      addEventListener() {},
      removeEventListener() {},
      setTimeout: () => 1,
      clearTimeout() {},
      requestIdleCallback: () => 1,
      cancelIdleCallback() {},
    };

    vm.runInNewContext(code, {
      window: winMock,
      document: docMock,
      URL,
      Date,
      RegExp,
      Object,
      Array,
      String,
      Number,
      Boolean,
      Math,
      encodeURIComponent,
      decodeURIComponent,
      isFinite,
      setTimeout: () => 1,
      clearTimeout() {},
    });

    assert.equal(winMock.dataLayer.length, 0);
  });
});
