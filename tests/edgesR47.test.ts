import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  float32ToPcm16,
  pcm16BufferToBase64,
  pcmToBase64,
  resolveLiveVoiceWsUrl,
  useLiveVoice,
  type UseLiveVoiceOptions,
} from '../src/hooks/useLiveVoice';

import {
  GracqChatDrawer,
  buildChatPayloadMessages,
  isSafeGeneratedImageUrl,
  isSafeMarkdownHref,
  isSafeMarkdownImageSrc,
} from '../src/components/GracqChatDrawer';

// ---------------------------------------------------------------------------
// Minimal React 19 hook runner & mock media/socket shims (zero external deps)
// ---------------------------------------------------------------------------

interface EffectSlot {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | void;
}

interface CallbackSlot {
  deps: readonly unknown[] | undefined;
  fn: unknown;
}

function depsChanged(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined
): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function mountLiveVoice(options?: UseLiveVoiceOptions) {
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const callbacks: CallbackSlot[] = [];
  const effects: EffectSlot[] = [];
  let mounted = true;
  let stateUpdatesAfterUnmount = 0;
  let latest!: ReturnType<typeof useLiveVoice>;

  const render = () => {
    if (!mounted) return latest;
    let stateIdx = 0;
    let refIdx = 0;
    let cbIdx = 0;
    let effectIdx = 0;
    const pendingEffects: Array<{
      slot: EffectSlot;
      create: () => (() => void) | void;
      deps: readonly unknown[] | undefined;
    }> = [];

    const prevDispatcher = internals.H;
    internals.H = {
      useState<T>(initial: T | (() => T)) {
        const idx = stateIdx++;
        if (idx >= states.length) {
          states.push(typeof initial === 'function' ? (initial as () => T)() : initial);
        }
        const setState = (next: T | ((prev: T) => T)) => {
          if (!mounted) {
            stateUpdatesAfterUnmount += 1;
            return;
          }
          const prevVal = states[idx] as T;
          const nextVal = typeof next === 'function' ? (next as (p: T) => T)(prevVal) : next;
          if (!Object.is(prevVal, nextVal)) {
            states[idx] = nextVal;
            render();
          }
        };
        return [states[idx] as T, setState] as const;
      },
      useRef<T>(initial: T) {
        if (refIdx >= refs.length) {
          refs.push({ current: initial });
        }
        return refs[refIdx++];
      },
      useCallback<T extends Function>(fn: T, deps?: readonly unknown[]) {
        const idx = cbIdx++;
        if (idx >= callbacks.length || depsChanged(callbacks[idx].deps, deps)) {
          callbacks[idx] = { deps, fn };
        }
        return callbacks[idx].fn as T;
      },
      useEffect(create: () => (() => void) | void, deps?: readonly unknown[]) {
        if (effectIdx >= effects.length) {
          const slot: EffectSlot = { deps: undefined, cleanup: undefined };
          effects.push(slot);
          pendingEffects.push({ slot, create, deps });
        } else {
          const slot = effects[effectIdx];
          if (depsChanged(slot.deps, deps)) {
            pendingEffects.push({ slot, create, deps });
          }
        }
        effectIdx++;
      },
    };

    try {
      latest = useLiveVoice(options);
    } finally {
      internals.H = prevDispatcher;
    }

    for (const pending of pendingEffects) {
      if (typeof pending.slot.cleanup === 'function') {
        pending.slot.cleanup();
      }
      pending.slot.deps = pending.deps;
      pending.slot.cleanup = pending.create();
    }

    return latest;
  };

  render();

  return {
    get current() {
      return latest;
    },
    get stateUpdatesAfterUnmount() {
      return stateUpdatesAfterUnmount;
    },
    unmount() {
      mounted = false;
      for (const slot of effects) {
        if (typeof slot.cleanup === 'function') {
          slot.cleanup();
          slot.cleanup = undefined;
        }
      }
    },
  };
}

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];
  static shouldThrowOnConstruct = false;

  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  onopen: ((ev?: unknown) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev?: unknown) => void) | null = null;
  closedWith: Array<{ code?: number; reason?: string }> = [];

  constructor(url: string) {
    if (MockWebSocket.shouldThrowOnConstruct) {
      throw new Error('WebSocket constructor blocked');
    }
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(_data: string) {}

  close(code?: number, reason?: string) {
    this.closedWith.push({ code, reason });
    this.readyState = MockWebSocket.CLOSED;
  }

  simulateOpen() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }

  simulateMessage(payload: unknown) {
    this.onmessage?.({ data: typeof payload === 'string' ? payload : JSON.stringify(payload) });
  }
}

class MockAudioContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  destination = {};
  closed = false;
  audioWorklet = {
    addModule: async (_url: string) => {},
  };

  constructor(_opts?: AudioContextOptions) {}

  async resume() {
    this.state = 'running';
  }

  async close() {
    this.closed = true;
    this.state = 'closed';
  }

  createMediaStreamSource(_stream: MediaStream) {
    return {
      connect: (_node: unknown) => {},
      disconnect: () => {},
    };
  }

  createScriptProcessor(_buf: number, _inCh: number, _outCh: number) {
    return {
      onaudioprocess: null as unknown,
      connect: (_node: unknown) => {},
      disconnect: () => {},
    };
  }

  createGain() {
    return {
      gain: { value: 1 },
      connect: (_node: unknown) => {},
      disconnect: () => {},
    };
  }

  createBuffer(_ch: number, len: number, _rate: number) {
    const data = new Float32Array(len);
    return {
      duration: len / 24000,
      getChannelData: () => data,
    };
  }

  createBufferSource() {
    return {
      buffer: null as unknown,
      onended: null as unknown,
      connect: () => {},
      disconnect: () => {},
      start: () => {},
      stop: () => {},
    };
  }
}

const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const origWebSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
const origAudioWorkletNode = Object.getOwnPropertyDescriptor(globalThis, 'AudioWorkletNode');
const origFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');

function restoreGlobals() {
  if (origWindow) Object.defineProperty(globalThis, 'window', origWindow);
  else delete (globalThis as Record<string, unknown>).window;
  if (origNavigator) Object.defineProperty(globalThis, 'navigator', origNavigator);
  else delete (globalThis as Record<string, unknown>).navigator;
  if (origWebSocket) Object.defineProperty(globalThis, 'WebSocket', origWebSocket);
  else delete (globalThis as Record<string, unknown>).WebSocket;
  if (origAudioWorkletNode) Object.defineProperty(globalThis, 'AudioWorkletNode', origAudioWorkletNode);
  else delete (globalThis as Record<string, unknown>).AudioWorkletNode;
  if (origFetch) Object.defineProperty(globalThis, 'fetch', origFetch);
  else delete (globalThis as Record<string, unknown>).fetch;
  MockWebSocket.instances = [];
  MockWebSocket.shouldThrowOnConstruct = false;
}

function setGlobal(name: string, value: unknown) {
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
}

// ---------------------------------------------------------------------------
// R47 Tests
// ---------------------------------------------------------------------------

describe('useLiveVoice R47 edge, rounding & cleanup hardening', () => {
  afterEach(restoreGlobals);

  it('pcmToBase64 matches float32ToPcm16 rounding sample-for-sample', () => {
    const samples = new Float32Array([-1.5, -1, -0.5, -0.1, 0, 0.1, 0.5, 1, 1.5, NaN, Infinity, -Infinity]);
    const expectedPcm16 = float32ToPcm16(samples);
    const expectedBuffer = expectedPcm16.buffer.slice(
      expectedPcm16.byteOffset,
      expectedPcm16.byteOffset + expectedPcm16.byteLength
    );
    assert.equal(pcmToBase64(samples), pcm16BufferToBase64(expectedBuffer));
  });

  it('resolveLiveVoiceWsUrl rejects malformed wsUrl values without caching and trims valid ones', async () => {
    setGlobal('window', { location: { protocol: 'https:', host: 'fb.netdev.be' } });

    const responses = ['wss://', 'ws://invalid host', 'http://example.com/live', '  wss://voice.example.com/live  '];
    let idx = 0;
    setGlobal('fetch', async () => ({
      ok: true,
      json: async () => ({ wsUrl: responses[idx++] }),
    }));

    assert.equal(await resolveLiveVoiceWsUrl('en'), 'wss://fb.netdev.be/live?lang=en');
    assert.equal(await resolveLiveVoiceWsUrl('fr'), 'wss://fb.netdev.be/live?lang=fr');
    assert.equal(await resolveLiveVoiceWsUrl('nl'), 'wss://fb.netdev.be/live?lang=nl');
    assert.equal(await resolveLiveVoiceWsUrl('en'), 'wss://voice.example.com/live?lang=en');
    // Cached trimmed URL should persist even if fetch fails afterwards
    assert.equal(await resolveLiveVoiceWsUrl(), 'wss://voice.example.com/live');
    assert.equal(idx, 4);
  });

  it('connect() and clearTranscripts() after unmount are safe no-ops without state updates', async () => {
    let fetchCalls = 0;
    setGlobal('window', { location: { protocol: 'https:', host: 'fb.netdev.be' }, AudioContext: MockAudioContext });
    setGlobal('WebSocket', MockWebSocket);
    setGlobal('fetch', async () => {
      fetchCalls += 1;
      return { ok: false, json: async () => ({}) };
    });

    const hook = mountLiveVoice({ lang: 'en' });
    hook.unmount();

    await hook.current.connect();
    hook.current.clearTranscripts();

    assert.equal(fetchCalls, 0);
    assert.equal(MockWebSocket.instances.length, 0);
    assert.equal(hook.stateUpdatesAfterUnmount, 0);
  });

  it('cleans up partially initialized AudioWorkletNode when port is missing or connect throws and falls back to ScriptProcessorNode', async () => {
    const stoppedTracks: number[] = [];
    const workletDisconnects: number[] = [];
    let portOnMessageSet = 0;
    let portOnMessageCleared = 0;
    let throwOnConnect = false;
    let omitPort = true;

    class FlakyAudioContext extends MockAudioContext {
      override createMediaStreamSource(_stream: MediaStream) {
        return {
          connect: (_node: unknown) => {
            if (throwOnConnect) {
              throwOnConnect = false;
              throw new Error('connect failed');
            }
          },
          disconnect: () => {},
        };
      }
    }

    class FlakyWorkletNode {
      port: { onmessage: unknown; postMessage?: (msg: unknown) => void } | undefined;
      constructor() {
        if (omitPort) {
          this.port = undefined;
        } else {
          let handler: unknown = null;
          this.port = {
            get onmessage() {
              return handler;
            },
            set onmessage(fn: unknown) {
              if (fn === null) portOnMessageCleared += 1;
              else portOnMessageSet += 1;
              handler = fn;
            },
          };
        }
      }
      disconnect() {
        workletDisconnects.push(1);
      }
    }

    setGlobal('window', { location: { protocol: 'https:', host: 'fb.netdev.be' }, AudioContext: FlakyAudioContext });
    setGlobal('WebSocket', MockWebSocket);
    setGlobal('AudioWorkletNode', FlakyWorkletNode);
    setGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop: () => stoppedTracks.push(1) }],
        }),
      },
    });

    const origWarn = console.warn;
    console.warn = () => {};
    try {
      const hook = mountLiveVoice({ lang: 'en' });
      await hook.current.connect();
      MockWebSocket.instances[0].simulateOpen();

      // Case 1: missing port -> disconnects local worklet and falls back
      await hook.current.startRecording();
      assert.equal(hook.current.isRecording, true);
      assert.equal(hook.current.captureMode, 'script-processor');
      assert.equal(workletDisconnects.length, 1);

      hook.current.stopRecording();
      assert.equal(stoppedTracks.length, 1);

      // Case 2: source.connect throws -> clears port.onmessage, disconnects local worklet, and falls back
      omitPort = false;
      throwOnConnect = true;
      await hook.current.startRecording();
      assert.equal(hook.current.isRecording, true);
      assert.equal(hook.current.captureMode, 'script-processor');
      assert.equal(portOnMessageSet, 1);
      assert.equal(portOnMessageCleared, 1);
      assert.equal(workletDisconnects.length, 2);

      hook.unmount();
      assert.equal(stoppedTracks.length, 2);
    } finally {
      console.warn = origWarn;
    }
  });

  it('stops lingering recording and clears reconnecting state when goAway reconnect fails to construct WebSocket', async () => {
    const stoppedTracks: number[] = [];
    setGlobal('window', { location: { protocol: 'https:', host: 'fb.netdev.be' }, AudioContext: MockAudioContext });
    setGlobal('WebSocket', MockWebSocket);
    setGlobal('AudioWorkletNode', undefined);
    setGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop: () => stoppedTracks.push(1) }],
        }),
      },
    });

    const origError = console.error;
    console.error = () => {};
    try {
      const hook = mountLiveVoice({ lang: 'en' });
      await hook.current.connect();
      const ws1 = MockWebSocket.instances[0];
      ws1.simulateOpen();
      await hook.current.startRecording();
      assert.equal(hook.current.isRecording, true);

      // Make next WebSocket construction fail during goAway reconnect
      MockWebSocket.shouldThrowOnConstruct = true;
      ws1.simulateMessage({ goAway: { timeLeft: '500ms' } });
      assert.equal(hook.current.isReconnecting, true);

      await new Promise((resolve) => setTimeout(resolve, 220));

      assert.equal(hook.current.isReconnecting, false);
      assert.equal(hook.current.isRecording, false);
      assert.equal(hook.current.error, 'Unable to establish live voice session.');
      assert.equal(stoppedTracks.length, 1);

      // Manual reconnect afterwards must NOT auto-resume recording from stale ref
      MockWebSocket.shouldThrowOnConstruct = false;
      await hook.current.connect();
      MockWebSocket.instances[1].simulateOpen();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(hook.current.isRecording, false);

      hook.unmount();
    } finally {
      console.error = origError;
    }
  });

  it('clears reconnecting state and stops recording when WebSocket is unavailable during connect', async () => {
    setGlobal('window', { location: { protocol: 'https:', host: 'fb.netdev.be' }, AudioContext: MockAudioContext });
    setGlobal('WebSocket', undefined);

    const hook = mountLiveVoice({ lang: 'en' });
    await hook.current.connect();

    assert.equal(hook.current.isConnected, false);
    assert.equal(hook.current.isReconnecting, false);
    assert.equal(hook.current.isRecording, false);
    assert.equal(hook.current.error, 'WebSocket is unavailable in this browser.');

    hook.unmount();
  });
});

describe('GracqChatDrawer R47 null/type guards & a11y hardening', () => {
  it('isSafeMarkdownHref rejects non-string truthy values without throwing', () => {
    assert.equal(isSafeMarkdownHref(123 as unknown as string), false);
    assert.equal(isSafeMarkdownHref({} as unknown as string), false);
    assert.equal(isSafeMarkdownHref([] as unknown as string), false);
    assert.equal(isSafeMarkdownHref(true as unknown as string), false);
    assert.equal(isSafeMarkdownHref(null as unknown as string), false);
    assert.equal(isSafeMarkdownHref('https://fb.netdev.be'), true);
  });

  it('isSafeMarkdownImageSrc and isSafeGeneratedImageUrl reject non-strings, traversal, and backslashes', () => {
    assert.equal(isSafeMarkdownImageSrc(123 as unknown as string), false);
    assert.equal(isSafeMarkdownImageSrc({} as unknown as string), false);
    assert.equal(isSafeMarkdownImageSrc('/images/../secret.png'), false);
    assert.equal(isSafeMarkdownImageSrc('/images/..\\secret.png'), false);
    assert.equal(isSafeMarkdownImageSrc('/images/sub\\photo.webp'), false);
    assert.equal(isSafeMarkdownImageSrc('/images/valid-photo.webp'), true);

    assert.equal(isSafeGeneratedImageUrl('/images/../secret.png'), false);
    assert.equal(isSafeGeneratedImageUrl('/images/sub\\photo.png'), false);
    assert.equal(isSafeGeneratedImageUrl('/images/generated.png'), true);
    assert.equal(isSafeGeneratedImageUrl('data:image/png;base64,iVBORw0KGgo='), true);
  });

  it('buildChatPayloadMessages handles non-array messages, null entries, and blank nextUserText safely', () => {
    assert.deepEqual(
      buildChatPayloadMessages(null as unknown as [], 'hello'),
      [{ role: 'user', text: 'hello' }]
    );

    const mixed = [
      null as unknown as { role: 'user'; text: string },
      undefined as unknown as { role: 'model'; text: string },
      { role: 'user' as const, text: 'valid question', type: 'text' as const },
      { role: 'model' as const, text: 'valid answer', type: 'text' as const },
      { role: 'model' as const, text: 'oops', type: 'text' as const, isError: true },
    ];
    assert.deepEqual(buildChatPayloadMessages(mixed, '   '), [
      { role: 'user', text: 'valid question' },
      { role: 'model', text: 'valid answer' },
    ]);
    assert.deepEqual(buildChatPayloadMessages(mixed, 42 as unknown as string), [
      { role: 'user', text: 'valid question' },
      { role: 'model', text: 'valid answer' },
    ]);
  });

  it('renders accessible dialog semantics when open and empty markup when closed', () => {
    const closedHtml = renderToStaticMarkup(
      React.createElement(GracqChatDrawer, { isOpen: false, onClose: () => {}, isDark: false })
    );
    assert.equal(closedHtml, '');

    const openHtml = renderToStaticMarkup(
      React.createElement(GracqChatDrawer, { isOpen: true, onClose: () => {}, isDark: true })
    );
    assert.match(openHtml, /role="dialog"/);
    assert.match(openHtml, /aria-modal="true"/);
    assert.match(openHtml, /aria-labelledby="gracq-drawer-title"/);
    assert.match(openHtml, /id="gracq-drawer-title"/);
    assert.match(openHtml, /role="log"/);
    assert.match(openHtml, /aria-live="polite"/);
    assert.match(openHtml, /aria-busy="false"/);
    assert.match(openHtml, /aria-pressed="false"/);
  });
});
