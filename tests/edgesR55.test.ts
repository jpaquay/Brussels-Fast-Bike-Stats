import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import {
  openApiSpec,
  renderSwaggerCss,
  renderSwaggerHtml,
  renderSwaggerInitJs,
} from '../src/data/swaggerDocs.ts';
import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis.ts';

function loadNdAnalytics(opts?: {
  hostname?: string;
  pathname?: string;
  cookie?: string;
  throwOnCookieRead?: boolean;
  throwOnCookieWrite?: boolean;
}) {
  const source = fs.readFileSync(path.join(process.cwd(), 'public', 'nd-analytics.js'), 'utf8');
  let rawCookie = opts?.cookie ?? 'nd_consent=granted';
  const appendedScripts: Array<{ src: string; async?: boolean }> = [];
  const dataLayer: unknown[][] = [];

  const createEl = (tag: string) => ({
    tag,
    type: '',
    textContent: '',
    async: false,
    src: '',
    style: { cssText: '' },
    children: [] as unknown[],
    parentNode: null as unknown,
    setAttribute() {},
    getAttribute() {
      return null;
    },
    addEventListener() {},
    appendChild(child: any) {
      child.parentNode = this;
      this.children.push(child);
      if (tag === 'head' && child.tag === 'script') {
        appendedScripts.push({ src: child.src, async: child.async });
      }
      return child;
    },
    removeChild(child: any) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
    },
  });

  const body = createEl('body');
  const head = createEl('head');
  const documentMock: Record<string, unknown> = {
    readyState: 'complete',
    documentElement: { lang: 'en', scrollTop: 0, clientHeight: 800, scrollHeight: 1000, appendChild: head.appendChild },
    body,
    head,
    createElement: createEl,
    addEventListener() {},
  };
  Object.defineProperty(documentMock, 'cookie', {
    get() {
      if (opts?.throwOnCookieRead) throw new Error('SecurityError');
      return rawCookie;
    },
    set(val: string) {
      if (opts?.throwOnCookieWrite) throw new Error('SecurityError');
      const pair = val.split(';')[0] ?? '';
      const eq = pair.indexOf('=');
      if (eq < 0) return;
      const k = pair.slice(0, eq).trim();
      const v = pair.slice(eq + 1).trim();
      const parts = rawCookie ? rawCookie.split('; ').filter((p) => !p.startsWith(`${k}=`)) : [];
      if (!/Max-Age=0\b/i.test(val) && v !== '') {
        parts.push(`${k}=${v}`);
      }
      rawCookie = parts.join('; ');
    },
  });

  const windowMock: Record<string, any> = {
    location: {
      hostname: opts?.hostname ?? 'fb.netdev.be',
      pathname: opts?.pathname ?? '/dashboard',
      href: `https://${opts?.hostname ?? 'fb.netdev.be'}${opts?.pathname ?? '/dashboard'}`,
    },
    dataLayer,
    history: { pushState() {}, replaceState() {} },
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
  };

  const sandbox = vm.createContext({
    window: windowMock,
    document: documentMock,
    URL,
    Date,
    RegExp,
    Object,
    Array,
    String,
    Number,
    Math,
    Boolean,
    Symbol,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
  });

  vm.runInContext(source, sandbox, { filename: 'nd-analytics.js' });
  const events = () =>
    dataLayer
      .filter((args) => args[0] === 'event')
      .map((args) => ({ name: args[1] as string, params: args[2] as Record<string, unknown> }));

  return { window: windowMock, events, appendedScripts, dataLayer, body };
}

function loadPcmWorklet(options?: unknown, throwOnPost = false) {
  const source = fs.readFileSync(path.join(process.cwd(), 'public', 'pcm-capture-worklet.js'), 'utf8');
  let RegisteredCtor: any = null;
  const posted: Array<{ buffer: ArrayBuffer; transfer: unknown[] }> = [];

  class MockAudioWorkletProcessor {
    port = {
      onmessage: null as ((event: unknown) => void) | null,
      postMessage(buffer: ArrayBuffer, transfer: unknown[] = []) {
        if (throwOnPost) throw new Error('postMessage failed');
        posted.push({ buffer, transfer });
      },
    };
  }

  const context = vm.createContext({
    AudioWorkletProcessor: MockAudioWorkletProcessor,
    registerProcessor(_name: string, ctor: unknown) {
      RegisteredCtor = ctor;
    },
    Int16Array,
    Math,
    Number,
    Object,
  });

  vm.runInContext(source, context, { filename: 'pcm-capture-worklet.js' });
  assert.ok(RegisteredCtor, 'Expected pcm-capture-processor registration');
  const processor = new RegisteredCtor(options);
  return { processor, posted };
}

describe('[BFBS-HARDEN-R55] public/nd-analytics.js prototype, PII, proxy & cookie hardening', () => {
  it('blocks prototype-chain event names and param keys such as constructor and __proto__', () => {
    const env = loadNdAnalytics({ cookie: 'nd_consent=granted' });

    env.window.ndTrack('constructor', { action: 'bad' });
    env.window.ndTrack('__proto__', { action: 'bad' });
    env.window.ndTrack('toString', { action: 'bad' });
    assert.equal(
      env.events().filter((e) => e.name !== 'page_view').length,
      0,
      'Prototype property names must never pass ALLOWED_EVENTS',
    );

    const polluted = Object.create({ filter_type: 'search', tab_name: 'inherited' });
    polluted.action = 'click';
    polluted.constructor = 'should-drop';
    env.window.ndTrack('analytics_interact', polluted);

    const tracked = env.events().filter((e) => e.name === 'analytics_interact');
    assert.equal(tracked.length, 1);
    assert.equal(tracked[0].params.action, 'click');
    assert.equal(tracked[0].params.tab_name, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(tracked[0].params, 'constructor'), false);
  });

  it('drops non-scalar values without throwing on null-prototype objects, symbols, NaN, Infinity, or functions', () => {
    const env = loadNdAnalytics({ cookie: 'nd_consent=granted' });

    assert.doesNotThrow(() => {
      env.window.ndTrack('tab_switch', {
        tab_name: Object.create(null),
        previous_tab: Symbol('sym'),
        action: NaN,
        cta_id: Infinity,
        method: -Infinity,
        source_surface: { nested: true },
        corridor_id: () => 'secret-fn',
      });
    });

    const ev = env.events().find((e) => e.name === 'tab_switch');
    assert.ok(ev);
    assert.equal(ev.params.tab_name, undefined);
    assert.equal(ev.params.previous_tab, undefined);
    assert.equal(ev.params.action, undefined);
    assert.equal(ev.params.cta_id, undefined);
    assert.equal(ev.params.method, undefined);
    assert.equal(ev.params.source_surface, undefined);
    assert.equal(ev.params.corridor_id, undefined);

    assert.doesNotThrow(() => {
      env.window.ndTrack('map_filter_change', {
        filter_type: '  search  ',
        filter_value: Object.create(null),
      });
      env.window.ndTrack('map_filter_change', {
        filter_type: 'search',
        filter_value: Symbol('raw-query'),
      });
      env.window.ndTrack('map_filter_change', {
        filter_type: 'search',
        filter_value: 'avenue louise 10',
      });
    });

    const filterEvents = env.events().filter((e) => e.name === 'map_filter_change');
    assert.equal(filterEvents.length, 3);
    assert.equal(filterEvents[0].params.filter_type, 'search');
    assert.equal(filterEvents[0].params.filter_value, 'cleared');
    assert.equal(filterEvents[1].params.filter_value, 'cleared');
    assert.equal(filterEvents[2].params.filter_value, 'active');
  });

  it('redacts PII (emails, encoded emails, JWTs, IPv4s) on direct ndTrack and ndSetContext calls', () => {
    const env = loadNdAnalytics({ cookie: 'nd_consent=granted' });
    const syntheticEmail = ['rider', 'example.invalid'].join('@');
    const syntheticEncoded = ['rider', '40example.invalid'].join('%');
    const syntheticJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NSJ9', 'sig'].join('.');
    const syntheticIp = ['203', '0', '113', '42'].join('.');

    env.window.ndSetContext({
      ui_lang: syntheticEmail,
      ui_theme: syntheticJwt,
      tab_name: syntheticIp,
    });

    env.window.ndTrack('cta_click', {
      cta_id: syntheticEmail,
      station_id: syntheticEncoded,
      source_surface: syntheticJwt,
      corridor_id: syntheticIp,
      action: 'open',
    });

    const ev = env.events().find((e) => e.name === 'cta_click');
    assert.ok(ev);
    assert.equal(ev.params.ui_lang, 'en');
    assert.equal(ev.params.ui_theme, undefined);
    assert.equal(ev.params.tab_name, undefined);
    assert.equal(ev.params.cta_id, undefined);
    assert.equal(ev.params.station_id, undefined);
    assert.equal(ev.params.source_surface, undefined);
    assert.equal(ev.params.corridor_id, undefined);
    assert.equal(ev.params.action, 'open');
  });

  it('survives throwing Proxy getters, Array payloads, malformed cookies, and SecurityError storage', () => {
    const malformed = loadNdAnalytics({ cookie: 'nd_internal=%E0%A4%A; nd_consent=%ZZ' });
    assert.doesNotThrow(() => malformed.window.ndTrack('cta_click', { cta_id: 'ok' }));
    assert.equal(malformed.events().length, 0);

    const lockedCookie = loadNdAnalytics({ throwOnCookieRead: true, throwOnCookieWrite: true });
    assert.doesNotThrow(() => lockedCookie.window.ndTrack('cta_click', { cta_id: 'ok' }));
    assert.equal(lockedCookie.events().length, 0);

    const env = loadNdAnalytics({ cookie: 'nd_consent=granted' });
    assert.doesNotThrow(() => env.window.ndTrack('cta_click', ['not-an-object']));
    assert.doesNotThrow(() => env.window.ndSetContext(['bad']));

    const throwingObj: Record<string, unknown> = {};
    Object.defineProperty(throwingObj, 'cta_id', {
      enumerable: true,
      get() {
        throw new Error('getter boom');
      },
    });
    assert.doesNotThrow(() => env.window.ndTrack('cta_click', throwingObj));
    assert.doesNotThrow(() => env.window.ndSetContext(throwingObj));

    const throwingKeysProxy = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('ownKeys boom');
        },
      },
    );
    assert.doesNotThrow(() => env.window.ndTrack('cta_click', throwingKeysProxy));
  });
});

describe('[BFBS-HARDEN-R55] public/pcm-capture-worklet.js robustness & DoS guards', () => {
  it('handles Symbol, null-proto, boolean, and throwing Proxy processorOptions without crashing', () => {
    assert.equal(loadPcmWorklet({ processorOptions: { bufferSize: Symbol('sz') } }).processor.bufferSize, 2048);
    assert.equal(loadPcmWorklet({ processorOptions: { bufferSize: Object.create(null) } }).processor.bufferSize, 2048);
    assert.equal(loadPcmWorklet({ processorOptions: { bufferSize: true } }).processor.bufferSize, 2048);
    assert.equal(loadPcmWorklet({ processorOptions: { bufferSize: [512] } }).processor.bufferSize, 2048);
    assert.equal(loadPcmWorklet({ processorOptions: { bufferSize: '512' } }).processor.bufferSize, 512);
    assert.equal(loadPcmWorklet({ processorOptions: { bufferSize: '   ' } }).processor.bufferSize, 2048);

    const throwingOpts = {};
    Object.defineProperty(throwingOpts, 'processorOptions', {
      enumerable: true,
      get() {
        throw new Error('options boom');
      },
    });
    assert.equal(loadPcmWorklet(throwingOpts).processor.bufferSize, 2048);

    const inheritedOpts = Object.create({ processorOptions: { bufferSize: 512 } });
    assert.equal(loadPcmWorklet(inheritedOpts).processor.bufferSize, 2048);
  });

  it('rejects non-finite/negative channelData.length, caps huge sparse frames, and normalizes corrupted offset', () => {
    const { processor, posted } = loadPcmWorklet({ processorOptions: { bufferSize: 256 } });

    assert.equal(processor.process([[{ length: Infinity }]]), true);
    assert.equal(processor.process([[{ length: -10 }]]), true);
    assert.equal(processor.process([[{ length: NaN }]]), true);
    assert.equal(posted.length, 0);

    // Corrupted offset should be reset cleanly before writing samples
    processor.offset = -5;
    assert.equal(processor.process([[new Float32Array([0.5, -0.5])]]), true);
    assert.equal(processor.offset, 2);

    processor.offset = NaN;
    processor.port.onmessage?.({ data: { type: 'flush' } });
    assert.equal(posted.length, 0);
    assert.equal(processor.offset, 0);

    // Cap malformed huge sparse frame so real-time audio thread cannot hang
    const sparse = { length: 1_000_000_000 } as Record<number | string, unknown>;
    assert.equal(processor.process([[sparse]]), true);
    assert.equal(posted.length, Math.floor(65536 / 256));
  });

  it('survives throwing message payloads and releases buffer memory on stop', () => {
    const { processor, posted } = loadPcmWorklet({ processorOptions: { bufferSize: 256 } });

    const throwingMsg = {};
    Object.defineProperty(throwingMsg, 'data', {
      enumerable: true,
      get() {
        throw new Error('msg boom');
      },
    });
    assert.doesNotThrow(() => processor.port.onmessage?.(throwingMsg));

    const inheritedCmd = { data: Object.create({ type: 'stop' }) };
    assert.doesNotThrow(() => processor.port.onmessage?.(inheritedCmd));
    assert.equal(processor.stopped, false);

    processor.process([[new Float32Array([0.25, 0.5])]]);
    processor.port.onmessage?.({ data: { type: 'stop' } });
    assert.equal(processor.stopped, true);
    assert.equal(processor.buffer, null);
    assert.equal(posted.length, 1);

    // Post-stop flush does not reallocate buffer
    processor.port.onmessage?.({ data: { type: 'flush' } });
    assert.equal(processor.buffer, null);
    assert.equal(posted.length, 1);
  });
});

describe('[BFBS-HARDEN-R55] src/data/swaggerDocs.ts OpenAPI contract parity', () => {
  it('matches server.ts request/response contracts for image, maps-chat, chat, stats-analysis, history-query & backfill', () => {
    const imageOp = openApiSpec.paths['/api/image'].post;
    const imageProps = imageOp.responses['200'].content['application/json'].schema.properties;
    assert.ok(imageProps.imageUrl, '/api/image 200 schema must document imageUrl');
    assert.ok(imageProps.cached, '/api/image 200 schema must document cached');
    assert.equal('url' in imageProps, false, '/api/image must not document stale url field');
    assert.ok(imageOp.responses['500'] && imageOp.responses['502']);

    const mapsOp = openApiSpec.paths['/api/maps-chat'].post;
    assert.ok(mapsOp.requestBody.content['application/json'].schema.properties.lang);
    const mapsProps = mapsOp.responses['200'].content['application/json'].schema.properties;
    assert.ok(mapsProps.text && mapsProps.urls && mapsProps.cached);
    assert.ok(mapsOp.responses['400'] && mapsOp.responses['429'] && mapsOp.responses['500']);

    const chatOp = openApiSpec.paths['/api/chat'].post;
    const chatProps = chatOp.responses['200'].content['application/json'].schema.properties;
    assert.ok(chatProps.text && chatProps.cached && chatProps.throttled);
    assert.ok(chatOp.responses['400'] && chatOp.responses['429'] && chatOp.responses['500']);

    const statsOp = openApiSpec.paths['/api/stats-analysis'].post;
    const statsProps = statsOp.responses['200'].content['application/json'].schema.properties;
    assert.ok(statsProps.text && statsProps.cached && statsProps.throttled);
    assert.ok(statsOp.responses['400'] && statsOp.responses['429'] && statsOp.responses['500']);

    const historyQueryOp = openApiSpec.paths['/api/bike-history-query'].get;
    for (const p of historyQueryOp.parameters) {
      assert.equal(p.required, false, `/api/bike-history-query param ${p.name} is optional on server.ts`);
    }
    const featureParam = historyQueryOp.parameters.find((p) => p.name === 'featureID');
    assert.equal(featureParam?.schema?.default, 'CB1101');
    assert.ok(historyQueryOp.responses['400'] && historyQueryOp.responses['500']);

    const backfillGet = openApiSpec.paths['/api/admin/backfill'].get;
    assert.equal(backfillGet.responses['405'].headers.Allow.schema.example, 'POST');
    const backfillPost = openApiSpec.paths['/api/admin/backfill'].post;
    assert.ok(backfillPost.responses['429'] && backfillPost.responses['500']);
  });

  it('keeps Swagger renderers clean and free of server.ts imports', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/data/swaggerDocs.ts'), 'utf8');
    assert.equal(/server\.ts|from\s+['"]\.\.?\/.*server/.test(src), false);
    assert.ok(renderSwaggerHtml().includes('/api-docs/swagger-init.js'));
    assert.ok(renderSwaggerCss().includes('.swagger-ui'));
    assert.doesNotThrow(() => new Function(renderSwaggerInitJs()));
  });
});

describe('[BFBS-HARDEN-R55] src/services/chartAxis.ts sparse & proxy resilience', () => {
  it('handles huge sparse arrays, custom string properties, throwing element getters, and Proxy length traps', () => {
    const sparse: number[] = [];
    sparse[0] = 50;
    sparse.length = 100_000_000;
    const t0 = Date.now();
    assert.equal(computeSafeAxisUpperBound(sparse), 100);
    assert.ok(Date.now() - t0 < 200, 'Sparse array scan must not iterate holes');

    const withExtraProp: any = [10, 20];
    withExtraProp.extra = 999_999;
    assert.equal(computeSafeAxisUpperBound(withExtraProp), 25);

    const throwingElem: unknown[] = [10, 0, 20];
    Object.defineProperty(throwingElem, 1, {
      enumerable: true,
      get() {
        throw new Error('element boom');
      },
    });
    assert.equal(computeSafeAxisUpperBound(throwingElem), 25);

    const throwingProxy = new Proxy([] as unknown[], {
      get(_target, prop) {
        if (prop === 'length') throw new Error('length boom');
        return undefined;
      },
    });
    assert.equal(computeSafeAxisUpperBound(throwingProxy, { minMax: 40 }), 40);
  });

  it('preserves formatting invariants on boundary ticks and nice ceilings', () => {
    assert.equal(formatAxisTick(999.49), '999');
    assert.equal(formatAxisTick(999.5), '1k');
    assert.equal(formatAxisTick(Object.create(null)), '0');
    assert.equal(formatPercentAxisTick(12.34, Object.create(null)), '12.3%');
    assert.equal(niceAxisMax(Number.MIN_VALUE), Number.MIN_VALUE);
    assert.equal(niceAxisMax(Number.MAX_VALUE), Number.MAX_VALUE);
  });
});
