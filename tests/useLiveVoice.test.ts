import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

import {
  applyTranscriptTurnChunk,
  base64ToPcmFloat32,
  computeNextPlayTime,
  float32ToPcm16,
  mergeTranscriptChunk,
  parseGoAwayDelayMs,
  pcm16BufferToBase64,
  pcmToBase64,
  resolveLiveVoiceWsUrl,
  useLiveVoice,
  type UseLiveVoiceOptions,
} from '../src/hooks/useLiveVoice';

// ---------------------------------------------------------------------------
// Minimal React 19 hook runner (matching tests/useFocusTrap.test.ts pattern)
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
  let latest!: ReturnType<typeof useLiveVoice>;
  let currentOpts = options;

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
          const prevVal = states[idx] as T;
          const nextVal = typeof next === 'function' ? (next as (p: T) => T)(prevVal) : next;
          if (!Object.is(prevVal, nextVal)) {
            states[idx] = nextVal;
            if (mounted) render();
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
        const idx = effectIdx++;
        if (idx >= effects.length) {
          const slot: EffectSlot = { deps: undefined, cleanup: undefined };
          effects.push(slot);
          pendingEffects.push({ slot, create, deps });
        } else if (depsChanged(effects[idx].deps, deps)) {
          pendingEffects.push({ slot: effects[idx], create, deps });
        }
      },
    };

    try {
      latest = useLiveVoice(currentOpts);
    } finally {
      internals.H = prevDispatcher;
    }

    for (const item of pendingEffects) {
      if (typeof item.slot.cleanup === 'function') item.slot.cleanup();
      item.slot.deps = item.deps;
      item.slot.cleanup = item.create();
    }
    return latest;
  };

  render();

  return {
    get current() {
      return latest;
    },
    rerender(next?: UseLiveVoiceOptions) {
      currentOpts = next;
      render();
    },
    unmount() {
      mounted = false;
      for (const slot of effects) {
        if (typeof slot.cleanup === 'function') slot.cleanup();
        slot.cleanup = undefined;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Minimal browser WebSocket / Web Audio / MediaDevices mocks
// ---------------------------------------------------------------------------

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  closedWith: Array<{ code?: number; reason?: string }> = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(code?: number, reason?: string) {
    this.closedWith.push({ code, reason });
    this.readyState = MockWebSocket.CLOSED;
  }

  emitOpen() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }

  emitMessage(payload: unknown) {
    this.onmessage?.({ data: typeof payload === 'string' ? payload : JSON.stringify(payload) });
  }

  emitError() {
    this.onerror?.();
  }

  emitClose() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }
}

interface MockAudioNode {
  connectedTo: unknown[];
  disconnected: boolean;
  connect(dest: unknown): unknown;
  disconnect(): void;
}

function makeAudioNode(): MockAudioNode {
  return {
    connectedTo: [],
    disconnected: false,
    connect(dest: unknown) {
      this.connectedTo.push(dest);
      return dest;
    },
    disconnect() {
      this.disconnected = true;
    },
  };
}

class MockBufferSource {
  buffer: { duration: number } | null = null;
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stopped = false;
  disconnected = false;
  static throwOnStart = false;
  static instances: MockBufferSource[] = [];

  constructor() {
    MockBufferSource.instances.push(this);
  }

  connect() {}
  disconnect() {
    this.disconnected = true;
  }
  start(at: number) {
    if (MockBufferSource.throwOnStart) {
      throw new Error('start failed');
    }
    this.startedAt = at;
  }
  stop() {
    this.stopped = true;
  }
}

class MockAudioContext {
  static instances: MockAudioContext[] = [];
  static workletShouldFail = false;
  static workletAddModuleGate: (() => Promise<void>) | null = null;
  static hasScriptProcessor = true;
  static lastProcessor: (MockAudioNode & { onaudioprocess: ((e: { inputBuffer: { getChannelData(ch: number): Float32Array } }) => void) | null }) | null = null;

  state: 'running' | 'suspended' | 'closed' = 'running';
  currentTime = 1.0;
  destination = {};
  closed = false;
  audioWorklet = {
    addModule: async () => {
      if (MockAudioContext.workletAddModuleGate) {
        await MockAudioContext.workletAddModuleGate();
      }
      if (MockAudioContext.workletShouldFail) {
        throw new Error('worklet unavailable');
      }
    },
  };

  constructor(public readonly options?: { sampleRate?: number }) {
    MockAudioContext.instances.push(this);
  }

  resume = async () => {
    this.state = 'running';
  };
  close = async () => {
    this.closed = true;
    this.state = 'closed';
  };
  createBuffer(_ch: number, len: number, sr: number) {
    const arr = new Float32Array(len);
    return {
      duration: len / sr,
      getChannelData: () => arr,
    };
  }
  createBufferSource() {
    return new MockBufferSource();
  }
  createMediaStreamSource() {
    return makeAudioNode();
  }
  createGain() {
    return { ...makeAudioNode(), gain: { value: 1 } };
  }
  createScriptProcessor = MockAudioContext.hasScriptProcessor
    ? () => {
        const proc = {
          ...makeAudioNode(),
          onaudioprocess: null as ((e: { inputBuffer: { getChannelData(ch: number): Float32Array } }) => void) | null,
        };
        MockAudioContext.lastProcessor = proc;
        return proc;
      }
    : undefined;
}

class MockAudioWorkletNode {
  static lastInstance: MockAudioWorkletNode | null = null;
  port: { onmessage: ((ev: { data: ArrayBuffer }) => void) | null } = { onmessage: null };
  disconnected = false;
  constructor() {
    MockAudioWorkletNode.lastInstance = this;
  }
  disconnect() {
    this.disconnected = true;
  }
}

function makeMockStream() {
  let stopped = 0;
  const track = {
    stop() {
      stopped++;
    },
  };
  return {
    getTracks: () => [track],
    get stoppedCount() {
      return stopped;
    },
  };
}

const origWindow = globalThis.window;
const origWebSocket = globalThis.WebSocket;
const origAudioWorkletNode = (globalThis as Record<string, unknown>).AudioWorkletNode;
const origNavigator = globalThis.navigator;
const origFetch = globalThis.fetch;

function installBrowserMocks(opts?: { getUserMedia?: () => Promise<unknown>; hasMediaDevices?: boolean }) {
  MockWebSocket.instances = [];
  MockAudioContext.instances = [];
  MockAudioContext.workletShouldFail = false;
  MockAudioContext.workletAddModuleGate = null;
  MockAudioContext.hasScriptProcessor = true;
  MockAudioContext.lastProcessor = null;
  MockBufferSource.instances = [];
  MockBufferSource.throwOnStart = false;
  MockAudioWorkletNode.lastInstance = null;

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { protocol: 'http:', host: 'localhost:3000' },
      AudioContext: MockAudioContext,
    },
  });
  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    value: MockWebSocket,
  });
  Object.defineProperty(globalThis, 'AudioWorkletNode', {
    configurable: true,
    value: MockAudioWorkletNode,
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value:
      opts?.hasMediaDevices === false
        ? {}
        : {
            mediaDevices: {
              getUserMedia: opts?.getUserMedia ?? (async () => makeMockStream()),
            },
          },
  });
}

afterEach(() => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow });
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: origWebSocket });
  Object.defineProperty(globalThis, 'AudioWorkletNode', { configurable: true, value: origAudioWorkletNode });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNavigator });
  globalThis.fetch = origFetch;
});

describe('useLiveVoice transcription turn buffering (PR #6 regression)', () => {
  it('preserves all prior input chunks when the final chunk arrives with finished=true', () => {
    const inputTurnTextRef = { current: '' };
    const inputTurnFinishedRef = { current: false };

    const chunks = [
      { text: 'How many cyclists', finished: false },
      { text: 'passed Rue de la Loi', finished: false },
      { text: 'this morning?', finished: true },
    ];

    const emitted: string[] = [];
    for (const chunk of chunks) {
      const merged = applyTranscriptTurnChunk(
        inputTurnTextRef,
        inputTurnFinishedRef,
        chunk.text,
        chunk.finished
      );
      emitted.push(merged);
    }

    assert.deepEqual(emitted, [
      'How many cyclists',
      'How many cyclists passed Rue de la Loi',
      'How many cyclists passed Rue de la Loi this morning?',
    ]);
    assert.equal(inputTurnTextRef.current, 'How many cyclists passed Rue de la Loi this morning?');
    assert.equal(inputTurnFinishedRef.current, true);

    // The next turn starts cleanly because the previous turn finished.
    const nextTurn = applyTranscriptTurnChunk(
      inputTurnTextRef,
      inputTurnFinishedRef,
      'And yesterday?',
      false
    );
    assert.equal(nextTurn, 'And yesterday?');
    assert.equal(inputTurnTextRef.current, 'And yesterday?');
    assert.equal(inputTurnFinishedRef.current, false);
  });

  it('preserves all prior output chunks when the final chunk arrives with finished=true (non-empty and empty final)', () => {
    const outputTurnTextRef = { current: '' };
    const outputTurnFinishedRef = { current: false };

    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, 'Rue de la Loi recorded', false),
      'Rue de la Loi recorded'
    );
    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, '1,420 cyclists', false),
      'Rue de la Loi recorded 1,420 cyclists'
    );
    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, 'by 09:00.', true),
      'Rue de la Loi recorded 1,420 cyclists by 09:00.'
    );
    assert.equal(outputTurnFinishedRef.current, true);

    // Next turn ending with an empty finished=true sentinel chunk must still preserve accumulated chunks.
    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, 'Peak hour was', false),
      'Peak hour was'
    );
    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, '08:00 to 09:00.', false),
      'Peak hour was 08:00 to 09:00.'
    );
    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, '', true),
      'Peak hour was 08:00 to 09:00.'
    );
    assert.equal(outputTurnTextRef.current, 'Peak hour was 08:00 to 09:00.');
    assert.equal(outputTurnFinishedRef.current, true);
  });

  it('isolates interleaved input and output turns and resets output cleanly after interruption', () => {
    const inputTurnTextRef = { current: '' };
    const inputTurnFinishedRef = { current: false };
    const outputTurnTextRef = { current: '' };
    const outputTurnFinishedRef = { current: false };

    const user1 = applyTranscriptTurnChunk(inputTurnTextRef, inputTurnFinishedRef, 'Compare Loi', false);
    const user2 = applyTranscriptTurnChunk(inputTurnTextRef, inputTurnFinishedRef, 'and Belliard', true);
    assert.equal(user1, 'Compare Loi');
    assert.equal(user2, 'Compare Loi and Belliard');

    const bot1 = applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, 'Loi leads Belliard', false);
    assert.equal(bot1, 'Loi leads Belliard');

    // Simulate barge-in interruption marking output turn finished.
    outputTurnFinishedRef.current = true;

    const botAfterInterrupt = applyTranscriptTurnChunk(
      outputTurnTextRef,
      outputTurnFinishedRef,
      'Sure, focusing on Belliard only.',
      true
    );
    assert.equal(botAfterInterrupt, 'Sure, focusing on Belliard only.');
    // Input turn buffer remains untouched by output updates.
    assert.equal(inputTurnTextRef.current, 'Compare Loi and Belliard');
  });

  it('merges punctuation and cumulative prefix chunks cleanly', () => {
    assert.equal(mergeTranscriptChunk('Hello', ', Brussels!'), 'Hello, Brussels!');
    assert.equal(mergeTranscriptChunk('Rue de', 'Rue de la Loi'), 'Rue de la Loi');
    assert.equal(mergeTranscriptChunk('Existing', '   '), 'Existing');
  });

  it('guards PCM conversion, base64 decoding, and playback scheduling against corrupt/NaN inputs', () => {
    const pcm = float32ToPcm16(new Float32Array([NaN, Infinity, -Infinity, 0.5, -1, 1]));
    assert.deepEqual(Array.from(pcm), [0, 0, 0, 16384, -32768, 32767]);

    const b64 = pcmToBase64(new Float32Array([NaN, Infinity, 0]));
    const decoded = base64ToPcmFloat32(b64);
    assert.equal(decoded.length, 3);
    assert.deepEqual(Array.from(decoded), [0, 0, 0]);

    assert.equal(base64ToPcmFloat32('!!!not-base64!!!').length, 0);
    assert.equal(base64ToPcmFloat32('').length, 0);
    assert.equal(base64ToPcmFloat32(null as unknown as string).length, 0);

    const t1 = computeNextPlayTime(NaN, NaN, NaN);
    assert.equal(Number.isFinite(t1), true);
    assert.ok(t1 >= 0);

    const t2 = computeNextPlayTime(1.0, 2.5, 0.02);
    assert.equal(t2, 2.5);
  });

  it('parses goAway delay durations with clamping and safe defaults', () => {
    assert.equal(parseGoAwayDelayMs(null), 400);
    assert.equal(parseGoAwayDelayMs(undefined), 400);
    assert.equal(parseGoAwayDelayMs(''), 400);
    assert.equal(parseGoAwayDelayMs('invalid'), 400);
    assert.equal(parseGoAwayDelayMs('100ms'), 150); // min clamp
    assert.equal(parseGoAwayDelayMs('800ms'), 200);
    assert.equal(parseGoAwayDelayMs('10000ms'), 1500); // max clamp
    assert.equal(parseGoAwayDelayMs('0.1s'), 250); // min clamp
    assert.equal(parseGoAwayDelayMs(' 5S '), 500);
    assert.equal(parseGoAwayDelayMs('30s'), 2000); // max clamp
  });

  it('encodes empty and multi-chunk (>32KB) PCM16 buffers to base64', () => {
    assert.equal(pcm16BufferToBase64(new ArrayBuffer(0)), '');
    const large = new Int16Array(20000); // 40,000 bytes > 0x8000 chunk size
    large[0] = 1024;
    large[large.length - 1] = -2048;
    const decoded = base64ToPcmFloat32(pcm16BufferToBase64(large.buffer));
    assert.equal(decoded.length, 20000);
    assert.ok(Math.abs(decoded[0] - 1024 / 32768) < 1e-4);
    assert.ok(Math.abs(decoded[decoded.length - 1] - -2048 / 32768) < 1e-4);
  });

  it('retries /api/voice-config after transient failure, rejects non-ws URLs, and appends lang correctly', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      if (calls === 1) {
        throw new Error('transient network error');
      }
      if (calls === 2) {
        // Non-ws URL must be ignored and not cached
        return new Response(JSON.stringify({ wsUrl: 'https://evil.example/live' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (calls === 3) {
        return new Response('unavailable', { status: 503 });
      }
      return new Response(JSON.stringify({ wsUrl: 'wss://voice.example.test/live?region=eu' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const first = await resolveLiveVoiceWsUrl('fr');
    assert.match(first, /^ws:\/\/localhost\/live\?lang=fr$/);

    const rejected = await resolveLiveVoiceWsUrl();
    assert.equal(rejected, 'ws://localhost/live');

    const httpErr = await resolveLiveVoiceWsUrl('en');
    assert.equal(httpErr, 'ws://localhost/live?lang=en');

    const cached = await resolveLiveVoiceWsUrl('nl');
    assert.equal(cached, 'wss://voice.example.test/live?region=eu&lang=nl');
    assert.equal(calls, 4);

    // Subsequent call reuses cached base URL without another fetch
    const reused = await resolveLiveVoiceWsUrl();
    assert.equal(reused, 'wss://voice.example.test/live?region=eu');
    assert.equal(calls, 4);
  });
});

describe('useLiveVoice hook lifecycle, audio capture, playback, and teardown', () => {
  it('connects idempotently, handles text messages, audio playback, barge-in, and malformed frames', async () => {
    installBrowserMocks();
    const hook = mountLiveVoice({ lang: 'en' });

    await hook.current.connect();
    await hook.current.connect(); // duplicate while CONNECTING is ignored
    assert.equal(MockWebSocket.instances.length, 1);

    const ws = MockWebSocket.instances[0];
    ws.emitOpen();
    assert.equal(hook.current.isConnected, true);
    assert.equal(hook.current.error, null);

    // Empty/whitespace text ignored
    hook.current.sendTextMessage('   ');
    assert.equal(ws.sent.length, 0);

    hook.current.sendTextMessage('Hello Gracq');
    assert.equal(ws.sent.length, 1);
    assert.deepEqual(JSON.parse(ws.sent[0]), { text: 'Hello Gracq' });
    assert.equal(hook.current.inputTranscript, 'Hello Gracq');
    assert.equal(hook.current.transcriptHistory.length, 1);

    // Malformed & non-object frames safely ignored
    ws.emitMessage('{bad json');
    ws.emitMessage('null');

    // Audio playback chunk schedules buffer source and toggles isSpeaking
    const pcmB64 = pcmToBase64(new Float32Array([0.1, -0.1, 0.2, -0.2]));
    ws.emitMessage({ audio: pcmB64 });
    assert.equal(hook.current.isSpeaking, true);
    assert.equal(MockBufferSource.instances.length, 1);
    const src1 = MockBufferSource.instances[0];
    assert.ok(src1.startedAt !== null);
    src1.onended?.();
    assert.equal(hook.current.isSpeaking, false);

    // Throwing source.start() cleans up without leaking isSpeaking
    MockBufferSource.throwOnStart = true;
    ws.emitMessage({ audio: pcmB64 });
    assert.equal(hook.current.isSpeaking, false);
    MockBufferSource.throwOnStart = false;

    // Barge-in interruption stops active audio and finishes output turn
    ws.emitMessage({ audio: pcmB64 });
    ws.emitMessage({ outputTranscription: { text: 'First half', finished: false } });
    assert.equal(hook.current.isSpeaking, true);
    ws.emitMessage({ interrupted: true });
    assert.equal(hook.current.isSpeaking, false);
    assert.equal(MockBufferSource.instances[MockBufferSource.instances.length - 1].stopped, true);
    ws.emitMessage({ outputTranscription: { text: 'Restarted.', finished: true } });
    assert.equal(hook.current.outputTranscript, 'Restarted.');

    // Transcript history caps at 40 entries
    for (let i = 0; i < 45; i++) {
      ws.emitMessage({ inputTranscription: { text: `turn ${i}`, finished: true } });
    }
    assert.equal(hook.current.transcriptHistory.length, 40);

    hook.current.clearTranscripts();
    assert.equal(hook.current.transcript, '');
    assert.equal(hook.current.inputTranscript, '');
    assert.equal(hook.current.outputTranscript, '');
    assert.equal(hook.current.transcriptHistory.length, 0);

    ws.emitError();
    assert.equal(hook.current.error, 'Live voice connection interrupted.');

    hook.current.disconnect();
    assert.equal(hook.current.isConnected, false);
    assert.equal(ws.closedWith.length, 1);
    assert.equal(ws.closedWith[0].code, 1000);
    assert.equal(MockAudioContext.instances[0]?.closed, true);

    hook.unmount();
  });

  it('closes WebSocket and output AudioContext when unmounted while connected', async () => {
    installBrowserMocks();
    const hook = mountLiveVoice({ lang: 'fr' });
    await hook.current.connect();
    const ws = MockWebSocket.instances[0];
    ws.emitOpen();
    assert.equal(hook.current.isConnected, true);

    hook.unmount();
    assert.equal(ws.closedWith.length, 1);
    assert.equal(ws.closedWith[0].code, 1000);
    assert.equal(MockAudioContext.instances[0]?.closed, true);
  });

  it('sets clear error when WebSocket is unavailable', async () => {
    installBrowserMocks();
    Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: undefined });
    const hook = mountLiveVoice();
    await hook.current.connect();
    assert.equal(hook.current.error, 'WebSocket is unavailable in this browser.');
    hook.unmount();
  });

  it('captures audio via AudioWorklet primary path and falls back to ScriptProcessorNode', async () => {
    const stream1 = makeMockStream();
    installBrowserMocks({ getUserMedia: async () => stream1 });
    const hook = mountLiveVoice();
    await hook.current.connect();
    const ws = MockWebSocket.instances[0];
    ws.emitOpen();

    await hook.current.startRecording();
    assert.equal(hook.current.isRecording, true);
    assert.equal(hook.current.captureMode, 'worklet');

    // Sending an ArrayBuffer from AudioWorkletNode forwards base64 PCM over WebSocket
    const frame = new Int16Array([100, -100, 200]).buffer;
    MockAudioWorkletNode.lastInstance?.port.onmessage?.({ data: frame });
    assert.equal(ws.sent.length, 1);
    assert.ok(JSON.parse(ws.sent[0]).audio.length > 0);

    hook.current.stopRecording();
    assert.equal(hook.current.isRecording, false);
    assert.equal(hook.current.captureMode, 'idle');
    assert.equal(stream1.stoppedCount, 1);
    assert.equal(MockAudioWorkletNode.lastInstance?.disconnected, true);

    // Fallback to ScriptProcessorNode when AudioWorklet addModule fails
    MockAudioContext.workletShouldFail = true;
    await hook.current.startRecording();
    assert.equal(hook.current.isRecording, true);
    assert.equal(hook.current.captureMode, 'script-processor');
    MockAudioContext.lastProcessor?.onaudioprocess?.({
      inputBuffer: { getChannelData: () => new Float32Array([0.1, -0.1]) },
    });
    assert.equal(ws.sent.length, 2);

    hook.unmount();
  });

  it('handles missing mediaDevices, denied mic permission, and unmount while getUserMedia is pending', async () => {
    installBrowserMocks({ hasMediaDevices: false });
    const hook1 = mountLiveVoice();
    await hook1.current.connect();
    MockWebSocket.instances[0].emitOpen();
    await hook1.current.startRecording();
    assert.match(hook1.current.error ?? '', /unavailable/i);
    hook1.unmount();

    installBrowserMocks({
      getUserMedia: async () => {
        throw new Error('Permission denied');
      },
    });
    const hook2 = mountLiveVoice();
    await hook2.current.connect();
    MockWebSocket.instances[0].emitOpen();
    await hook2.current.startRecording();
    assert.match(hook2.current.error ?? '', /denied/i);
    assert.equal(hook2.current.isRecording, false);
    hook2.unmount();

    // Race condition: disconnect/unmount while getUserMedia is still pending stops leaked tracks
    const lateStream = makeMockStream();
    let resolveMic!: (s: unknown) => void;
    installBrowserMocks({
      getUserMedia: () =>
        new Promise((resolve) => {
          resolveMic = resolve;
        }),
    });
    const hook3 = mountLiveVoice();
    await hook3.current.connect();
    MockWebSocket.instances[0].emitOpen();
    const pendingRec = hook3.current.startRecording();
    hook3.unmount();
    resolveMic(lateStream);
    await pendingRec;
    assert.equal(lateStream.stoppedCount, 1);
    assert.equal(hook3.current.isRecording, false);
  });

  it('rotates session gracefully on goAway, ignores stale socket onclose, and caps reconnect attempts', async () => {
    installBrowserMocks();
    const hook = mountLiveVoice();
    await hook.current.connect();
    const ws1 = MockWebSocket.instances[0];
    ws1.emitOpen();

    ws1.emitMessage({ goAway: { timeLeft: '100ms' } }); // clamped to 150ms
    assert.equal(hook.current.isReconnecting, true);
    assert.match(hook.current.goAwayNotice ?? '', /100ms/);

    await new Promise((r) => setTimeout(r, 200));
    assert.equal(MockWebSocket.instances.length, 2);
    const ws2 = MockWebSocket.instances[1];
    ws2.emitOpen();
    assert.equal(hook.current.isConnected, true);
    assert.equal(hook.current.isReconnecting, false);

    // Late onclose from replaced ws1 must NOT tear down active ws2!
    ws1.emitClose();
    assert.equal(hook.current.isConnected, true);

    // Manual disconnect cancels any pending goAway reconnect timer
    ws2.emitMessage({ goAway: { timeLeft: '100ms' } });
    hook.current.disconnect();
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(MockWebSocket.instances.length, 2);

    hook.unmount();
  });

  it('stops auto-reconnecting after MAX_GO_AWAY_RECONNECTS (3) attempts', async () => {
    installBrowserMocks();
    const hook = mountLiveVoice();
    await hook.current.connect();
    let currentWs = MockWebSocket.instances[0];
    currentWs.emitOpen();

    // Note: ws.onopen resets reconnectAttemptsRef to 0, so simulate 3 consecutive goAway frames before reopen
    currentWs.emitMessage({ goAway: { timeLeft: '30s' } });
    currentWs.emitMessage({ goAway: { timeLeft: '30s' } });
    currentWs.emitMessage({ goAway: { timeLeft: '30s' } });
    currentWs.emitMessage({ goAway: { timeLeft: '30s' } }); // 4th hits cap

    assert.equal(hook.current.isReconnecting, false);
    assert.match(hook.current.goAwayNotice ?? '', /time limit reached/i);
    hook.unmount();
  });

  it('ignores stale ws1 onopen/onerror/onmessage/onclose after ws2 replaces it (PR #22 regression)', async () => {
    installBrowserMocks();
    const hook = mountLiveVoice();
    await hook.current.connect();
    const ws1 = MockWebSocket.instances[0];
    ws1.emitOpen();
    await hook.current.startRecording();
    assert.equal(hook.current.isRecording, true);

    // Rotate to ws2 via goAway while recording
    ws1.emitMessage({ goAway: { timeLeft: '100ms' } });
    assert.equal(hook.current.isReconnecting, true);

    await new Promise((r) => setTimeout(r, 200));
    assert.equal(MockWebSocket.instances.length, 2);
    const ws2 = MockWebSocket.instances[1];
    ws2.emitOpen();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(hook.current.isConnected, true);
    assert.equal(hook.current.isReconnecting, false);
    assert.equal(hook.current.isRecording, true, 'recording should resume seamlessly on ws2.onopen');

    // Start active audio playback on ws2
    const pcmB64 = pcmToBase64(new Float32Array([0.1, -0.1, 0.2, -0.2]));
    ws2.emitMessage({ audio: pcmB64 });
    ws2.emitMessage({ outputTranscription: { text: 'Active ws2 reply', finished: false } });
    const srcCountAfterWs2 = MockBufferSource.instances.length;
    assert.equal(hook.current.isSpeaking, true);

    // Late events from stale ws1 must ALL be ignored
    ws1.emitError();
    assert.equal(hook.current.error, null, 'stale ws1 onerror must not overwrite error');

    ws1.emitMessage({ audio: pcmB64 });
    assert.equal(MockBufferSource.instances.length, srcCountAfterWs2, 'stale ws1 audio must not play');

    ws1.emitMessage({ interrupted: true });
    assert.equal(hook.current.isSpeaking, true, 'stale ws1 interrupt must not halt ws2 playback');

    ws1.emitMessage({ outputTranscription: { text: 'STALE', finished: true } });
    assert.equal(hook.current.outputTranscript, 'Active ws2 reply', 'stale ws1 transcript must be ignored');

    ws1.emitMessage({ goAway: { timeLeft: '100ms' } });
    assert.equal(hook.current.isReconnecting, false, 'stale ws1 goAway must not schedule reconnect');

    ws1.emitOpen();
    assert.equal(hook.current.isConnected, true, 'stale ws1 onopen must be ignored');

    ws1.emitClose();
    assert.equal(hook.current.isConnected, true, 'stale ws1 onclose must not tear down ws2');

    // Wait past ws1 goAway window to confirm no spurious ws3 was created
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(MockWebSocket.instances.length, 2);

    hook.unmount();
  });

  it('prevents duplicate sockets on overlapping connect() and connect->disconnect->connect races', async () => {
    installBrowserMocks();
    const hook = mountLiveVoice();

    // Overlapping connect() calls while wsRef is null (resolveLiveVoiceWsUrl is cached async)
    await Promise.all([hook.current.connect(), hook.current.connect()]);
    assert.equal(MockWebSocket.instances.length, 1, 'overlapping connect() must yield only one WebSocket');

    // Rapid connect -> disconnect -> connect must leave only the latest socket active
    const wsFirst = MockWebSocket.instances[0];
    hook.current.disconnect();
    assert.equal(wsFirst.closedWith.length, 1);

    await hook.current.connect();
    assert.equal(MockWebSocket.instances.length, 2);
    const wsSecond = MockWebSocket.instances[1];
    wsSecond.emitOpen();
    assert.equal(hook.current.isConnected, true);

    // Late close on wsFirst must not affect wsSecond
    wsFirst.emitClose();
    assert.equal(hook.current.isConnected, true);

    hook.unmount();
  });

  it('releases mic stream and AudioContext when socket closes while audioWorklet.addModule is pending', async () => {
    const stream = makeMockStream();
    let resolveAddModule!: () => void;
    installBrowserMocks({ getUserMedia: async () => stream });
    MockAudioContext.workletAddModuleGate = () =>
      new Promise<void>((resolve) => {
        resolveAddModule = resolve;
      });

    const hook = mountLiveVoice();
    await hook.current.connect();
    const ws = MockWebSocket.instances[0];
    ws.emitOpen();

    const recPromise = hook.current.startRecording();
    // Wait until addModule gate is installed
    await new Promise((r) => setTimeout(r, 10));
    // Simulate goAway rotation closing ws before addModule resolves
    ws.emitMessage({ goAway: { timeLeft: '30s' } });
    ws.emitClose();

    resolveAddModule();
    await recPromise;
    assert.equal(stream.stoppedCount, 1, 'mic track must be stopped when socket closes mid-addModule');
    assert.equal(hook.current.isRecording, false);
    assert.equal(hook.current.captureMode, 'idle');

    hook.unmount();
  });
});
