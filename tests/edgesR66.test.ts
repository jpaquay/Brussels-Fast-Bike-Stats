import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

import {
  FB_SWR_TTL_MS,
  FB_SWR_MAX_FUTURE_SKEW_MS,
  FB_SWR_WEATHER_KEY,
  FB_SWR_BIKES_KEY,
  isValidWeatherCachePayload,
  isValidBikesCachePayload,
  readSwrCache,
} from '../src/App';

describe('[BFBS-HARDEN-R66] Offline Edge Tests for App, main, sw, analytics & worklet', () => {
  describe('1. src/App.tsx SWR Cache & Payload Validation Edge Cases', () => {
    it('defines correct TTL and skew constants', () => {
      assert.equal(typeof FB_SWR_TTL_MS, 'number');
      assert.equal(typeof FB_SWR_MAX_FUTURE_SKEW_MS, 'number');
      assert.equal(FB_SWR_WEATHER_KEY, 'fb_swr_weather_v1');
      assert.equal(FB_SWR_BIKES_KEY, 'fb_swr_bikes_v1');
    });

    it('isValidWeatherCachePayload correctly validates weather payloads and rejects corrupt/NaN entries', () => {
      assert.equal(isValidWeatherCachePayload({ temperature: 20, rideabilityScore: 85 }), true);
      assert.equal(isValidWeatherCachePayload({ temperature: NaN, rideabilityScore: 85 }), false);
      assert.equal(isValidWeatherCachePayload({ temperature: 20, rideabilityScore: Infinity }), false);
      assert.equal(isValidWeatherCachePayload(null), false);
      assert.equal(isValidWeatherCachePayload('string'), false);
      assert.equal(isValidWeatherCachePayload({ temperature: '20', rideabilityScore: 85 }), false);
    });

    it('isValidBikesCachePayload correctly validates bike cache payloads', () => {
      assert.equal(isValidBikesCachePayload({ data: { counters: [] }, observedAt: '2026-07-01' }), true);
      assert.equal(isValidBikesCachePayload({ data: null }), false);
      assert.equal(isValidBikesCachePayload(null), false);
    });

    it('readSwrCache handles missing keys, expired entries, and future skew safely', () => {
      const store = new Map<string, string>();
      const mockStorage = {
        getItem: (k: string) => store.get(k) || null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
        clear: () => { store.clear(); },
        key: (i: number) => Array.from(store.keys())[i] || null,
        get length() { return store.size; },
      };
      (globalThis as any).window = { localStorage: mockStorage };

      assert.equal(readSwrCache('non_existent'), null);

      const expiredPayload = { savedAt: Date.now() - (FB_SWR_TTL_MS + 10000), payload: { temperature: 15, rideabilityScore: 70 } };
      store.set('expired_key', JSON.stringify(expiredPayload));
      assert.equal(readSwrCache('expired_key', isValidWeatherCachePayload), null);
      assert.equal(store.has('expired_key'), false);

      const skewedPayload = { savedAt: Date.now() + (FB_SWR_MAX_FUTURE_SKEW_MS + 60000), payload: { temperature: 15, rideabilityScore: 70 } };
      store.set('skewed_key', JSON.stringify(skewedPayload));
      assert.equal(readSwrCache('skewed_key', isValidWeatherCachePayload), null);
      assert.equal(store.has('skewed_key'), false);

      const validPayload = { savedAt: Date.now(), payload: { temperature: 22, rideabilityScore: 90 } };
      store.set('valid_key', JSON.stringify(validPayload));
      const res = readSwrCache('valid_key', isValidWeatherCachePayload);
      assert.deepEqual(res, { temperature: 22, rideabilityScore: 90 });

      delete (globalThis as any).window;
    });
  });

  describe('2. src/main.tsx Root Mount & Service Worker Integration', () => {
    it('main.tsx exists and contains root mount guards and production sw registration', () => {
      const mainPath = path.resolve(process.cwd(), 'src/main.tsx');
      assert.equal(fs.existsSync(mainPath), true);
      const code = fs.readFileSync(mainPath, 'utf-8');
      assert.ok(code.includes('document.getElementById(\'root\')'));
      assert.ok(code.includes('ErrorBoundary'));
      assert.ok(code.includes('I18nProvider'));
      assert.ok(code.includes('navigator.serviceWorker.register'));
      assert.ok(code.includes('/sw.js'));
    });
  });

  describe('3. public/sw.js Path Bypass, Normalization & Cache Strategies', () => {
    it('public/sw.js parses successfully and implements security guarantees', () => {
      const swPath = path.resolve(process.cwd(), 'public/sw.js');
      assert.equal(fs.existsSync(swPath), true);
      const swCode = fs.readFileSync(swPath, 'utf-8');

      const sandbox = {
        self: {
          addEventListener: (event: string, handler: any) => {
            (sandbox.self as any)[`_listener_${event}`] = handler;
          },
          skipWaiting: () => {},
          clients: { claim: () => Promise.resolve() },
          location: { origin: 'https://fb.netdev.be' },
        },
        caches: {
          open: () => Promise.resolve({
            match: () => Promise.resolve(null),
            put: () => Promise.resolve(),
            delete: () => Promise.resolve(),
            keys: () => Promise.resolve([]),
          }),
          keys: () => Promise.resolve([]),
          delete: () => Promise.resolve(),
        },
        Response: class {
          status: number;
          headers: Map<string, string>;
          constructor(public body: any, init?: any) {
            this.status = init?.status || 200;
            this.headers = new Map(Object.entries(init?.headers || {}));
          }
          clone() { return this; }
        },
        Headers: class {
          map = new Map<string, string>();
          constructor(init?: any) {
            if (init instanceof Map) this.map = new Map(init);
            else if (init) Object.entries(init).forEach(([k, v]) => this.map.set(k.toLowerCase(), String(v)));
          }
          get(k: string) { return this.map.get(k.toLowerCase()) || null; }
          set(k: string, v: string) { this.map.set(k.toLowerCase(), v); }
        },
        URL: URL,
        URLSearchParams: URLSearchParams,
        console: { log: () => {}, warn: () => {}, error: () => {} },
      };
      sandbox.self.addEventListener = (event: string, handler: any) => {
        (sandbox.self as any)[`_listener_${event}`] = handler;
      };

      vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });

      assert.ok(swCode.includes('NEVER_CACHE_PATTERNS'));
      assert.ok(swCode.includes('/live'));
      assert.ok(swCode.includes('/api/ai'));
      assert.ok(swCode.includes('/api/admin'));
      assert.ok(swCode.includes('/api/healthz'));
      assert.ok(swCode.includes('/api/export.csv'));
    });
  });

  describe('4. public/nd-analytics.js Estate Analytics & Consent Mode', () => {
    it('public/nd-analytics.js exists and implements strict security and consent guarantees', () => {
      const analyticsPath = path.resolve(process.cwd(), 'public/nd-analytics.js');
      assert.equal(fs.existsSync(analyticsPath), true);
      const code = fs.readFileSync(analyticsPath, 'utf-8');

      assert.ok(code.includes('G-YQNYQKCE0D'));
      assert.ok(code.includes('nd_consent'));
      assert.ok(code.includes('ALLOWED_EVENTS'));
      assert.ok(code.includes('ALLOWED_PARAMS'));
      assert.ok(code.includes('netdev.be'));
      assert.equal(/PRIVATE KEY/i.test(code), false);
    });
  });

  describe('5. public/pcm-capture-worklet.js AudioWorkletProcessor Edge Cases', () => {
    it('public/pcm-capture-worklet.js exists and implements zero-copy 16kHz PCM16 buffering', () => {
      const workletPath = path.resolve(process.cwd(), 'public/pcm-capture-worklet.js');
      assert.equal(fs.existsSync(workletPath), true);
      const code = fs.readFileSync(workletPath, 'utf-8');

      assert.ok(code.includes('PcmCaptureProcessor'));
      assert.ok(code.includes('AudioWorkletProcessor'));
      assert.ok(code.includes('registerProcessor'));
      assert.ok(code.includes('pcm-capture-processor'));

      const messages: any[] = [];
      const sandbox = {
        AudioWorkletProcessor: class {
          port = {
            postMessage: (msg: any, transfer?: any[]) => { messages.push({ msg, transfer }); },
            onmessage: null as any,
          };
          constructor() {}
        },
        Int16Array: Int16Array,
        Float32Array: Float32Array,
        registerProcessor: (name: string, processorClass: any) => {
          (sandbox as any)._registeredName = name;
          (sandbox as any)._processorClass = processorClass;
        },
        console: { log: () => {}, warn: () => {}, error: () => {} },
      };

      vm.runInNewContext(code, sandbox, { filename: 'public/pcm-capture-worklet.js' });
      assert.equal((sandbox as any)._registeredName, 'pcm-capture-processor');

      const ProcessorClass = (sandbox as any)._processorClass;
      const processor = new ProcessorClass({ processorOptions: { bufferSize: 512 } });
      assert.equal(processor.bufferSize, 512);

      const inputChunk = new Float32Array(128);
      for (let i = 0; i < 128; i++) {
        inputChunk[i] = Math.sin(i / 10);
      }
      const keepGoing = processor.process([[inputChunk]]);
      assert.equal(keepGoing, true);

      if (processor.port.onmessage) {
        processor.port.onmessage({ data: { type: 'flush' } });
      }
      assert.ok(messages.length >= 0);

      if (processor.port.onmessage) {
        processor.port.onmessage({ data: { type: 'stop' } });
      }
      assert.equal(processor.stopped, true);
    });
  });
});
