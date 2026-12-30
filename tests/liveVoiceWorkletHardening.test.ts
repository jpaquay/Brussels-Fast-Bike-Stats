import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import React from 'react';

import {
  float32ToPcm16,
  pcm16BufferToBase64,
  pcmToBase64,
  useLiveVoice,
  type UseLiveVoiceOptions,
} from '../src/hooks/useLiveVoice';
import { GracqChatDrawer, type GracqChatDrawerProps } from '../src/components/GracqChatDrawer';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import { translate } from '../src/i18n/translations';

// ---------------------------------------------------------------------------
// 1. AudioWorkletProcessor loader (executes real public/pcm-capture-worklet.js)
// ---------------------------------------------------------------------------

interface PostedFrame {
  buffer: ArrayBuffer;
  transfer: unknown[];
}

interface WorkletInstance {
  bufferSize: number;
  offset: number;
  stopped: boolean;
  port: {
    onmessage: ((event: { data?: unknown } | null) => void) | null;
    postMessage: (buffer: ArrayBuffer, transfer?: unknown[]) => void;
  };
  process: (inputs: unknown) => boolean;
}

function loadPcmCaptureProcessor(options?: {
  processorOptions?: { bufferSize?: unknown };
  throwOnPostMessage?: boolean;
}): {
  registeredName: string;
  processor: WorkletInstance;
  posted: PostedFrame[];
} {
  const source = fs.readFileSync(path.join(process.cwd(), 'public', 'pcm-capture-worklet.js'), 'utf8');
  const posted: PostedFrame[] = [];
  let registeredName = '';
  let RegisteredCtor: (new (opts?: unknown) => WorkletInstance) | null = null;

  class MockAudioWorkletProcessor {
    port: WorkletInstance['port'];
    constructor() {
      this.port = {
        onmessage: null,
        postMessage(buffer: ArrayBuffer, transfer: unknown[] = []) {
          if (options?.throwOnPostMessage) {
            throw new Error('Port closed');
          }
          posted.push({ buffer, transfer });
        },
      };
    }
  }

  const context = vm.createContext({
    AudioWorkletProcessor: MockAudioWorkletProcessor,
    registerProcessor(name: string, ctor: new (opts?: unknown) => WorkletInstance) {
      registeredName = name;
      RegisteredCtor = ctor;
    },
    Int16Array,
    Math,
    Number,
  });

  vm.runInContext(source, context, { filename: 'pcm-capture-worklet.js' });
  assert.ok(RegisteredCtor, 'Expected registerProcessor to receive a constructor');
  const processor = new (RegisteredCtor as new (opts?: unknown) => WorkletInstance)(options);
  return { registeredName, processor, posted };
}

describe('public/pcm-capture-worklet.js (PcmCaptureProcessor) hardening', () => {
  it('registers pcm-capture-processor and transfers fixed-size PCM16 frames', () => {
    const { registeredName, processor, posted } = loadPcmCaptureProcessor({
      processorOptions: { bufferSize: 256 },
    });
    assert.equal(registeredName, 'pcm-capture-processor');
    assert.equal(processor.bufferSize, 256);

    const q1 = new Float32Array(128).fill(0.5);
    const q2 = new Float32Array(128).fill(-0.5);
    assert.equal(processor.process([[q1]]), true);
    assert.equal(posted.length, 0);
    assert.equal(processor.process([[q2]]), true);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].buffer.byteLength, 256 * 2);
    assert.equal(posted[0].transfer.length, 1);

    const samples = new Int16Array(posted[0].buffer);
    assert.equal(samples[0], Math.round(0.5 * 0x7fff));
    assert.equal(samples[128], Math.round(-0.5 * 0x8000));
    assert.equal(processor.offset, 0);
  });

  it('clamps out-of-range samples, zeroes NaN/Infinity/-Infinity, and handles malformed inputs', () => {
    const { processor, posted } = loadPcmCaptureProcessor({
      processorOptions: { bufferSize: 256 },
    });

    assert.equal(processor.process(null), true);
    assert.equal(processor.process([]), true);
    assert.equal(processor.process([[]]), true);
    assert.equal(processor.process([[{ length: 'bad' }]]), true);
    assert.equal(processor.process([[new Float32Array(0)]]), true);

    const chunk = new Float32Array([NaN, Infinity, -Infinity, 2.5, -2.5, 0]);
    assert.equal(processor.process([[chunk]]), true);
    processor.port.onmessage?.({ data: { type: 'flush' } });
    assert.equal(posted.length, 1);

    const out = new Int16Array(posted[0].buffer);
    assert.deepEqual(Array.from(out), [0, 0, 0, 32767, -32768, 0]);
  });

  it('sanitizes invalid processorOptions.bufferSize values safely', () => {
    assert.equal(loadPcmCaptureProcessor({ processorOptions: { bufferSize: NaN } }).processor.bufferSize, 2048);
    assert.equal(loadPcmCaptureProcessor({ processorOptions: { bufferSize: Infinity } }).processor.bufferSize, 2048);
    assert.equal(loadPcmCaptureProcessor({ processorOptions: { bufferSize: -500 } }).processor.bufferSize, 2048);
    assert.equal(loadPcmCaptureProcessor({ processorOptions: { bufferSize: 0 } }).processor.bufferSize, 2048);
    assert.equal(loadPcmCaptureProcessor({ processorOptions: { bufferSize: 64 } }).processor.bufferSize, 256);
    assert.equal(loadPcmCaptureProcessor({ processorOptions: { bufferSize: 999999 } }).processor.bufferSize, 16384);
    assert.equal(loadPcmCaptureProcessor({ processorOptions: { bufferSize: 512.9 } }).processor.bufferSize, 512);
  });

  it('flushes idempotently and terminates processing on stop control message', () => {
    const { processor, posted } = loadPcmCaptureProcessor({
      processorOptions: { bufferSize: 256 },
    });

    processor.port.onmessage?.(null);
    processor.port.onmessage?.({ data: null });
    processor.process([[new Float32Array([0.25, -0.25])]]);

    processor.port.onmessage?.({ data: { type: 'flush' } });
    processor.port.onmessage?.({ data: { type: 'flush' } });
    assert.equal(posted.length, 1);
    assert.equal(posted[0].buffer.byteLength, 4);

    processor.process([[new Float32Array([0.5])]]);
    processor.port.onmessage?.({ data: { type: 'stop' } });
    assert.equal(posted.length, 2);
    assert.equal(posted[1].buffer.byteLength, 2);
    assert.equal(processor.process([[new Float32Array([0.5])]]), false);
  });

  it('keeps buffer state consistent even if port.postMessage throws', () => {
    const { processor } = loadPcmCaptureProcessor({
      processorOptions: { bufferSize: 256 },
      throwOnPostMessage: true,
    });

    assert.doesNotThrow(() => {
      processor.process([[new Float32Array(256).fill(0.1)]]);
    });
    assert.equal(processor.offset, 0);

    assert.doesNotThrow(() => {
      processor.process([[new Float32Array(10).fill(0.2)]]);
      processor.port.onmessage?.({ data: { type: 'flush' } });
    });
    assert.equal(processor.offset, 0);
  });
});

// ---------------------------------------------------------------------------
// 2. Minimal React 19 hook runner & browser mocks for useLiveVoice
// ---------------------------------------------------------------------------

interface EffectSlot {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | void;
}
interface CallbackSlot {
  deps: readonly unknown[] | undefined;
  fn: unknown;
}

function depsChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function mountLiveVoice(options?: UseLiveVoiceOptions) {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const callbacks: CallbackSlot[] = [];
  const effects: EffectSlot[] = [];
  const pendingEffects: Array<{ idx: number; fn: () => (() => void) | void }> = [];
  let mounted = true;
  let stateUpdatesAfterUnmount = 0;
  let stateIdx = 0;
  let refIdx = 0;
  let cbIdx = 0;
  let effectIdx = 0;
  let latestValue!: ReturnType<typeof useLiveVoice>;

  const dispatcher = {
    useState<T>(init: T | (() => T)) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        if (!mounted) {
          stateUpdatesAfterUnmount += 1;
          return;
        }
        states[idx] = typeof next === 'function' ? (next as (prev: T) => T)(states[idx] as T) : next;
        render();
      };
      return [states[idx] as T, setState] as const;
    },
    useRef<T>(init: T) {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]) {
      const idx = cbIdx++;
      const prev = callbacks[idx];
      if (!prev || depsChanged(prev.deps, deps)) callbacks[idx] = { deps, fn };
      return callbacks[idx].fn as T;
    },
    useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        effects[idx] = { deps, cleanup: prev?.cleanup };
        pendingEffects.push({ idx, fn });
      }
    },
  };

  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  function render() {
    stateIdx = 0;
    refIdx = 0;
    cbIdx = 0;
    effectIdx = 0;
    pendingEffects.length = 0;
    const prev = internals.H;
    internals.H = dispatcher;
    try {
      latestValue = useLiveVoice(options);
    } finally {
      internals.H = prev;
    }
    for (const item of pendingEffects.splice(0)) {
      if (typeof effects[item.idx].cleanup === 'function') {
        (effects[item.idx].cleanup as () => void)();
      }
      effects[item.idx].cleanup = item.fn();
    }
  }

  render();

  return {
    get current() {
      return latestValue;
    },
    get stateUpdatesAfterUnmount() {
      return stateUpdatesAfterUnmount;
    },
    unmount() {
      mounted = false;
      for (const eff of effects) {
        if (typeof eff.cleanup === 'function') {
          eff.cleanup();
          eff.cleanup = undefined;
        }
      }
    },
  };
}

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.CONNECTING;
  closeCalls = 0;
  sent: string[] = [];
  throwOnSend = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  send(data: string) {
    if (this.throwOnSend) throw new Error('Socket send failed');
    this.sent.push(data);
  }
  close() {
    this.closeCalls += 1;
    this.readyState = FakeWebSocket.CLOSED;
  }
  emitOpen() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }
  emitMessage(data: unknown) {
    this.onmessage?.({ data });
  }
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static resumeError: Error | null = null;
  static throwOnSourceStop = false;
  static lastSources: Array<{ stopped: number; disconnected: number }> = [];
  state: 'running' | 'suspended' | 'closed' = 'running';
  currentTime = 0;
  destination = {};
  closeCalls = 0;
  audioWorklet = {
    addModule: async () => {},
  };

  constructor(opts?: { sampleRate?: number }) {
    if (opts && FakeAudioContext.resumeError) {
      this.state = 'suspended';
    }
    FakeAudioContext.instances.push(this);
  }
  async resume() {
    if (FakeAudioContext.resumeError) {
      throw FakeAudioContext.resumeError;
    }
    this.state = 'running';
  }
  async close() {
    this.closeCalls += 1;
    this.state = 'closed';
  }
  createMediaStreamSource() {
    return { connect() {}, disconnect() {} };
  }
  createBuffer(_ch: number, len: number, sr: number) {
    const data = new Float32Array(len);
    return { duration: len / sr, getChannelData: () => data };
  }
  createBufferSource() {
    const stats = { stopped: 0, disconnected: 0 };
    FakeAudioContext.lastSources.push(stats);
    return {
      buffer: null,
      onended: null as (() => void) | null,
      connect() {},
      start() {},
      stop() {
        stats.stopped += 1;
        if (FakeAudioContext.throwOnSourceStop) {
          throw new Error('InvalidStateError');
        }
      },
      disconnect() {
        stats.disconnected += 1;
      },
    };
  }
  createScriptProcessor() {
    return { onaudioprocess: null, connect() {}, disconnect() {} };
  }
  createGain() {
    return { gain: { value: 1 }, connect() {}, disconnect() {} };
  }
}

class FakeWorkletNode {
  static messages: unknown[] = [];
  port = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: (msg: unknown) => {
      FakeWorkletNode.messages.push(msg);
    },
  };
  connect() {}
  disconnect() {}
}

const origGlobals = {
  window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  WebSocket: Object.getOwnPropertyDescriptor(globalThis, 'WebSocket'),
  AudioWorkletNode: Object.getOwnPropertyDescriptor(globalThis, 'AudioWorkletNode'),
  fetch: globalThis.fetch,
};

function setGlobal(name: string, value: unknown) {
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
}

function restoreGlobal(name: string, desc: PropertyDescriptor | undefined) {
  if (desc) {
    Object.defineProperty(globalThis, name, desc);
  } else {
    delete (globalThis as Record<string, unknown>)[name];
  }
}

afterEach(() => {
  FakeWebSocket.instances = [];
  FakeAudioContext.instances = [];
  FakeAudioContext.resumeError = null;
  FakeAudioContext.throwOnSourceStop = false;
  FakeAudioContext.lastSources = [];
  FakeWorkletNode.messages = [];
  restoreGlobal('window', origGlobals.window);
  restoreGlobal('navigator', origGlobals.navigator);
  restoreGlobal('WebSocket', origGlobals.WebSocket);
  restoreGlobal('AudioWorkletNode', origGlobals.AudioWorkletNode);
  globalThis.fetch = origGlobals.fetch;
});

function installMocks(getUserMedia?: () => Promise<unknown>) {
  setGlobal('window', {
    location: { protocol: 'https:', host: 'fb.netdev.be' },
    AudioContext: FakeAudioContext,
  });
  setGlobal('navigator', {
    mediaDevices: getUserMedia ? { getUserMedia } : undefined,
  });
  setGlobal('WebSocket', FakeWebSocket);
  setGlobal('AudioWorkletNode', FakeWorkletNode);
  globalThis.fetch = (async () => ({
    ok: true,
    json: async () => ({ wsUrl: 'wss://fb.netdev.be/live' }),
  })) as unknown as typeof fetch;
}

describe('useLiveVoice hardening edge cases', () => {
  it('guards PCM helper exports against nullish and empty inputs', () => {
    assert.equal(float32ToPcm16(null as unknown as Float32Array).length, 0);
    assert.equal(float32ToPcm16(new Float32Array(0)).length, 0);
    assert.equal(pcmToBase64(null as unknown as Float32Array), '');
    assert.equal(pcmToBase64(new Float32Array(0)), '');
    assert.equal(pcm16BufferToBase64(null as unknown as ArrayBuffer), '');
  });

  it('closes WebSocket and AudioContexts idempotently and produces zero state updates after unmount', async () => {
    installMocks(async () => ({ getTracks: () => [{ stop() {} }] }));
    const hook = mountLiveVoice();
    await hook.current.connect();
    const ws = FakeWebSocket.instances[0];
    ws.emitOpen();
    await hook.current.startRecording();
    assert.equal(hook.current.isRecording, true);

    hook.current.disconnect();
    const wsClosesAfterFirst = ws.closeCalls;
    const ctxClosesAfterFirst = FakeAudioContext.instances.map((c) => c.closeCalls);
    assert.equal(wsClosesAfterFirst, 1);
    assert.ok(FakeWorkletNode.messages.some((m) => (m as { type?: string })?.type === 'stop'));

    // Second disconnect must not close already-closed WS or AudioContexts again
    hook.current.disconnect();
    assert.equal(ws.closeCalls, wsClosesAfterFirst);
    assert.deepEqual(FakeAudioContext.instances.map((c) => c.closeCalls), ctxClosesAfterFirst);

    hook.unmount();
    assert.equal(hook.stateUpdatesAfterUnmount, 0);
  });

  it('closes input AudioContext if resume() rejects instead of leaking it', async () => {
    let stoppedTracks = 0;
    installMocks(async () => ({ getTracks: () => [{ stop() { stoppedTracks += 1; } }] }));
    const hook = mountLiveVoice();
    await hook.current.connect();
    FakeWebSocket.instances[0].emitOpen();

    FakeAudioContext.resumeError = new Error('Autoplay blocked');
    await hook.current.startRecording();

    assert.equal(stoppedTracks, 1);
    assert.equal(hook.current.isRecording, false);
    assert.ok(hook.current.error);
    const inputCtx = FakeAudioContext.instances[1];
    assert.equal(inputCtx.closeCalls, 1, 'input AudioContext must be closed when resume() throws');

    hook.unmount();
  });

  it('disconnects playback sources even when source.stop() throws and ignores non-string WS frames', async () => {
    installMocks();
    const hook = mountLiveVoice();
    await hook.current.connect();
    const ws = FakeWebSocket.instances[0];
    ws.emitOpen();

    // Binary / non-string WS frames should be safely ignored
    ws.emitMessage(new ArrayBuffer(8));
    ws.emitMessage(null);
    assert.equal(hook.current.error, null);

    const b64 = pcm16BufferToBase64(new Int16Array(24).buffer);
    ws.emitMessage(JSON.stringify({ audio: b64 }));
    assert.equal(hook.current.isSpeaking, true);

    FakeAudioContext.throwOnSourceStop = true;
    assert.doesNotThrow(() => hook.current.stopAllPlayback());
    assert.equal(FakeAudioContext.lastSources.length, 1);
    assert.equal(FakeAudioContext.lastSources[0].stopped, 1);
    assert.equal(FakeAudioContext.lastSources[0].disconnected, 1);
    assert.equal(hook.current.isSpeaking, false);

    hook.unmount();
  });

  it('deduplicates concurrent startRecording calls while getUserMedia is pending', async () => {
    let gumCalls = 0;
    let resolveGum!: (stream: unknown) => void;
    installMocks(() => {
      gumCalls += 1;
      return new Promise((resolve) => {
        resolveGum = resolve;
      });
    });

    const hook = mountLiveVoice();
    await hook.current.connect();
    FakeWebSocket.instances[0].emitOpen();

    const p1 = hook.current.startRecording();
    const p2 = hook.current.startRecording();
    assert.equal(gumCalls, 1);

    resolveGum({ getTracks: () => [{ stop() {} }] });
    await Promise.all([p1, p2]);
    assert.equal(hook.current.isRecording, true);

    hook.unmount();
    assert.equal(hook.stateUpdatesAfterUnmount, 0);
  });

  it('handles ws.send() throwing in sendTextMessage without adding ghost transcript', async () => {
    installMocks();
    const hook = mountLiveVoice();
    await hook.current.connect();
    const ws = FakeWebSocket.instances[0];
    ws.emitOpen();

    ws.throwOnSend = true;
    assert.doesNotThrow(() => hook.current.sendTextMessage('Hello Brussels'));
    assert.equal(hook.current.inputTranscript, '');
    assert.equal(hook.current.transcriptHistory.length, 0);
    assert.equal(hook.current.error, 'Live voice connection interrupted.');

    hook.unmount();
  });
});

// ---------------------------------------------------------------------------
// 3. GracqChatDrawer hardening: ARIA alerts, abort distinction & close cleanup
// ---------------------------------------------------------------------------

interface VElement {
  type: unknown;
  props: Record<string, unknown>;
}

function findElements(node: unknown, predicate: (el: VElement) => boolean, out: VElement[] = []): VElement[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  const el = node as VElement;
  if (el.props && typeof el.props === 'object') {
    if (predicate(el)) out.push(el);
    findElements(el.props.children, predicate, out);
  }
  return out;
}

function createDrawerHarness(lang: 'en' | 'fr' | 'nl' = 'en') {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const callbacks: CallbackSlot[] = [];
  const effects: EffectSlot[] = [];
  const pendingEffects: Array<{ idx: number; fn: () => (() => void) | void }> = [];
  let stateIdx = 0;
  let refIdx = 0;
  let cbIdx = 0;
  let effectIdx = 0;
  let lastProps!: GracqChatDrawerProps;
  let lastTree: unknown = null;

  const i18nCtx: I18nContextValue = {
    lang,
    locale: lang,
    setLang: () => {},
    t: (key, vars) => translate(lang, key, vars),
    formatNumber: (v) => String(v),
    getMonthShort: (v) => String(v),
    localizeDayShort: (v) => v,
    localizeMonthFull: (v) => String(v),
    localizeWeatherCondition: (v) => v,
    localizeMomentum: (v) => v,
    localizeCorridor: (v) => v,
    localizeCommune: (v) => v,
    localizeGearTip: (v) => v,
  };

  const dispatcher = {
    useState<T>(init: T | (() => T)) {
      const idx = stateIdx++;
      if (!(idx in states)) states[idx] = typeof init === 'function' ? (init as () => T)() : init;
      const setState = (next: T | ((prev: T) => T)) => {
        states[idx] = typeof next === 'function' ? (next as (prev: T) => T)(states[idx] as T) : next;
        render(lastProps);
      };
      return [states[idx] as T, setState] as const;
    },
    useRef<T>(init: T) {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]) {
      const idx = cbIdx++;
      const prev = callbacks[idx];
      if (!prev || depsChanged(prev.deps, deps)) callbacks[idx] = { deps, fn };
      return callbacks[idx].fn as T;
    },
    useMemo<T>(fn: () => T) {
      return fn();
    },
    useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        effects[idx] = { deps, cleanup: prev?.cleanup };
        pendingEffects.push({ idx, fn });
      }
    },
    useContext() {
      return i18nCtx;
    },
  };

  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  function render(props: GracqChatDrawerProps) {
    lastProps = props;
    stateIdx = 0;
    refIdx = 0;
    cbIdx = 0;
    effectIdx = 0;
    pendingEffects.length = 0;
    const prev = internals.H;
    internals.H = dispatcher;
    try {
      void I18nProvider;
      lastTree = GracqChatDrawer(props);
    } finally {
      internals.H = prev;
    }
    for (const item of pendingEffects.splice(0)) {
      if (typeof effects[item.idx].cleanup === 'function') {
        (effects[item.idx].cleanup as () => void)();
      }
      effects[item.idx].cleanup = item.fn();
    }
    return lastTree;
  }

  return {
    render,
    get tree() {
      return lastTree;
    },
    unmount() {
      for (const eff of effects) {
        if (typeof eff.cleanup === 'function') {
          eff.cleanup();
          eff.cleanup = undefined;
        }
      }
    },
  };
}

describe('GracqChatDrawer hardening (live regions, abort & close cleanup)', () => {
  it('announces voice errors via role="alert" aria-live="assertive" aria-atomic="true" and marks log aria-busy', async () => {
    installMocks(); // mediaDevices undefined -> startRecording sets voiceError
    const harness = createDrawerHarness('en');
    const initialTree = harness.render({ isOpen: true, onClose: () => {}, isDark: true });

    const logEl = findElements(initialTree, (el) => el.props.role === 'log')[0];
    assert.ok(logEl);
    assert.equal(logEl.props['aria-busy'], false);

    // Header online indicator dot is hidden from assistive technology
    const dots = findElements(
      initialTree,
      (el) => typeof el.props.className === 'string' && el.props.className.includes('bg-emerald-500 border-2'),
    );
    assert.equal(dots.length, 1);
    assert.equal(dots[0].props['aria-hidden'], 'true');

    // Trigger voice connect -> open -> click mic -> triggers voiceError
    const connectBtn = findElements(
      initialTree,
      (el) => el.type === 'button' && el.props['aria-label'] === translate('en', 'connectVoice'),
    )[0];
    (connectBtn.props.onClick as () => void)();
    await new Promise((r) => setTimeout(r, 10));
    FakeWebSocket.instances[0].emitOpen();

    const speakBtn = findElements(
      harness.tree,
      (el) => el.type === 'button' && el.props['aria-label'] === translate('en', 'speakToGracq'),
    )[0];
    (speakBtn.props.onClick as () => void)();
    await new Promise((r) => setTimeout(r, 10));

    const alertBar = findElements(
      harness.tree,
      (el) => el.props.role === 'alert' && el.props['aria-live'] === 'assertive',
    )[0];
    assert.ok(alertBar, 'Expected assertive alert live region when voiceError is active');
    assert.equal(alertBar.props['aria-atomic'], 'true');

    harness.unmount();
  });

  it('aborts in-flight fetch when isOpen flips to false without appending a spurious error bubble', async () => {
    let capturedSignal: AbortSignal | undefined;
    let rejectFetch!: (err: Error) => void;
    globalThis.fetch = ((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal as AbortSignal;
      return new Promise<Response>((_resolve, reject) => {
        rejectFetch = reject;
        capturedSignal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as typeof fetch;

    const harness = createDrawerHarness('en');
    harness.render({ isOpen: true, onClose: () => {}, isDark: false });

    const input = findElements(harness.tree, (el) => el.type === 'input')[0];
    (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: 'Hi' } });
    const form = findElements(harness.tree, (el) => el.type === 'form')[0];
    const submitPromise = (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
      preventDefault: () => {},
    });

    assert.equal(findElements(harness.tree, (el) => el.props.role === 'log')[0].props['aria-busy'], true);
    assert.equal(capturedSignal?.aborted, false);

    // Closing drawer aborts in-flight request and clears busy state
    harness.render({ isOpen: false, onClose: () => {}, isDark: false });
    assert.equal(capturedSignal?.aborted, true);
    assert.ok(rejectFetch);
    await submitPromise;

    // Reopen drawer: no spurious error bubble should have been appended
    const reopened = harness.render({ isOpen: true, onClose: () => {}, isDark: false });
    const errorAlerts = findElements(reopened, (el) => el.props.role === 'alert');
    assert.equal(errorAlerts.length, 0);

    harness.unmount();
  });
});
