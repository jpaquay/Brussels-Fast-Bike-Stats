import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import React from 'react';

import {
  getActiveFocusTrapDepth,
  getFocusableElements,
  useFocusTrap,
} from '../src/hooks/useFocusTrap';

import {
  isEditableTarget,
  shouldIgnoreShortcutEvent,
  resolveAppShortcut,
} from '../src/hooks/useKeyboardShortcuts';

import {
  float32ToPcm16,
  pcmToBase64,
  pcm16BufferToBase64,
  resolveLiveVoiceWsUrl,
  useLiveVoice,
  type UseLiveVoiceOptions,
} from '../src/hooks/useLiveVoice';

// ---------------------------------------------------------------------------
// Minimal React 19 hook runner for offline hook lifecycle tests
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

function createHookRunner<TResult, TArg>(hookFn: (arg: TArg) => TResult, initialArg: TArg) {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const callbacks: CallbackSlot[] = [];
  const effects: EffectSlot[] = [];
  const pendingEffects: Array<{ idx: number; fn: () => (() => void) | void }> = [];
  let mounted = true;
  let stateIdx = 0;
  let refIdx = 0;
  let cbIdx = 0;
  let effectIdx = 0;
  let currentArg = initialArg;
  let latestValue!: TResult;

  const dispatcher = {
    useState<T>(init: T | (() => T)) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        if (!mounted) return;
        states[idx] = typeof next === 'function' ? (next as (prev: T) => T)(states[idx] as T) : next;
        render(currentArg);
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

  function render(arg: TArg) {
    currentArg = arg;
    stateIdx = 0;
    refIdx = 0;
    cbIdx = 0;
    effectIdx = 0;
    pendingEffects.length = 0;
    const prev = internals.H;
    internals.H = dispatcher;
    try {
      latestValue = hookFn(arg);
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

  render(initialArg);

  return {
    get current() {
      return latestValue;
    },
    rerender(nextArg: TArg) {
      render(nextArg);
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

// ---------------------------------------------------------------------------
// Global snapshot/restore helpers
// ---------------------------------------------------------------------------

const origGlobals = {
  window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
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

class MockWebSocketR74 {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: MockWebSocketR74[] = [];
  readyState = MockWebSocketR74.CONNECTING;
  closeCalls = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;

  constructor(public url: string) {
    MockWebSocketR74.instances.push(this);
  }
  send() {}
  close() {
    this.closeCalls += 1;
    this.readyState = MockWebSocketR74.CLOSED;
  }
  emitOpen() {
    this.readyState = MockWebSocketR74.OPEN;
    this.onopen?.();
  }
  emitClose() {
    this.readyState = MockWebSocketR74.CLOSED;
    this.onclose?.();
  }
  emitMessage(payload: unknown) {
    this.onmessage?.({ data: typeof payload === 'string' ? payload : JSON.stringify(payload) });
  }
}

class MockAudioContextR74 {
  static instances: MockAudioContextR74[] = [];
  static throwStartOnCall = -1;
  static startCallCount = 0;
  static nextDuration = 0.5;
  static scheduledTimes: number[] = [];
  state: 'running' | 'suspended' | 'closed' = 'running';
  currentTime = 1;
  destination = {};
  audioWorklet = { addModule: async () => {} };

  constructor() {
    MockAudioContextR74.instances.push(this);
  }
  async resume() {
    this.state = 'running';
  }
  async close() {
    this.state = 'closed';
  }
  createMediaStreamSource() {
    return { connect() {}, disconnect() {} };
  }
  createBuffer(_ch: number, len: number) {
    const data = new Float32Array(len);
    return { duration: MockAudioContextR74.nextDuration, getChannelData: () => data };
  }
  createBufferSource() {
    return {
      buffer: null,
      onended: null as (() => void) | null,
      connect() {},
      disconnect() {},
      stop() {},
      start(when: number) {
        MockAudioContextR74.startCallCount += 1;
        if (MockAudioContextR74.startCallCount === MockAudioContextR74.throwStartOnCall) {
          throw new Error('Synthetic start failure');
        }
        MockAudioContextR74.scheduledTimes.push(when);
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

class MockWorkletNodeR74 {
  port = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage() {},
  };
  connect() {}
  disconnect() {}
}

afterEach(() => {
  MockWebSocketR74.instances = [];
  MockAudioContextR74.instances = [];
  MockAudioContextR74.throwStartOnCall = -1;
  MockAudioContextR74.startCallCount = 0;
  MockAudioContextR74.nextDuration = 0.5;
  MockAudioContextR74.scheduledTimes = [];
  restoreGlobal('window', origGlobals.window);
  restoreGlobal('document', origGlobals.document);
  restoreGlobal('navigator', origGlobals.navigator);
  restoreGlobal('WebSocket', origGlobals.WebSocket);
  restoreGlobal('AudioWorkletNode', origGlobals.AudioWorkletNode);
  globalThis.fetch = origGlobals.fetch;
});

function installVoiceMocks() {
  setGlobal('window', {
    location: { protocol: 'https:', host: 'example.test' },
    AudioContext: MockAudioContextR74,
  });
  setGlobal('navigator', {
    mediaDevices: {
      getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
    },
  });
  setGlobal('WebSocket', MockWebSocketR74);
  setGlobal('AudioWorkletNode', MockWorkletNodeR74);
  globalThis.fetch = (async () => ({
    ok: true,
    json: async () => ({ wsUrl: 'wss://example.test/live' }),
  })) as unknown as typeof fetch;
}

// ---------------------------------------------------------------------------
// 1. useFocusTrap R74 hardening tests
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R74] useFocusTrap hardening', () => {
  it('guards getFocusableElements against null container and throwing closest()', () => {
    assert.deepEqual(getFocusableElements(null as unknown as HTMLElement), []);
    assert.deepEqual(getFocusableElements({} as unknown as HTMLElement), []);

    const safeEl = {
      hasAttribute: () => false,
      getAttribute: () => null,
      matches: () => false,
      closest: () => {
        throw new Error('Unsupported selector');
      },
      getClientRects: () => [{ width: 10, height: 10 }],
      tabIndex: 0,
    };
    const noRectsEl = {
      hasAttribute: () => false,
      getAttribute: () => null,
      matches: () => false,
      getClientRects: undefined,
      tabIndex: 0,
    };
    const container = {
      querySelectorAll: () => [safeEl, noRectsEl],
    } as unknown as HTMLElement;

    const found = getFocusableElements(container);
    assert.equal(found.length, 1);
    assert.equal(found[0], safeEl);
  });

  it('ignores Escape/Tab with keyCode 229 or AltGraph and tolerates missing document/window during teardown', () => {
    const keyListeners: Array<(e: Partial<KeyboardEvent>) => void> = [];
    const rafQueue: Array<() => void> = [];
    let rafSeq = 0;

    const trigger = {
      isConnected: true,
      hasAttribute: () => false,
      getAttribute: () => null,
      matches: () => false,
      getClientRects: () => [{ width: 10, height: 10 }],
      focus() {},
    };
    const btn = {
      hasAttribute: () => false,
      getAttribute: () => null,
      matches: () => false,
      getClientRects: () => [{ width: 10, height: 10 }],
      tabIndex: 0,
      focus() {},
    };
    const container = {
      isConnected: true,
      contains: () => false,
      hasAttribute: () => false,
      setAttribute() {},
      querySelectorAll: () => [btn],
      focus() {},
    } as unknown as HTMLElement;

    class MockHTMLElement {}
    Object.setPrototypeOf(trigger, MockHTMLElement.prototype);

    setGlobal('HTMLElement', MockHTMLElement);
    setGlobal('document', {
      activeElement: trigger,
      body: {},
      documentElement: {},
    });
    setGlobal('window', {
      requestAnimationFrame(cb: () => void) {
        rafQueue.push(cb);
        return ++rafSeq;
      },
      cancelAnimationFrame() {},
      addEventListener(_type: string, fn: (e: Partial<KeyboardEvent>) => void) {
        keyListeners.push(fn);
      },
      removeEventListener(_type: string, fn: (e: Partial<KeyboardEvent>) => void) {
        const idx = keyListeners.indexOf(fn);
        if (idx !== -1) keyListeners.splice(idx, 1);
      },
    });

    let closeCalls = 0;
    let prevented = 0;
    const runner = createHookRunner(
      (opts: { isOpen: boolean }) =>
        useFocusTrap({
          isOpen: opts.isOpen,
          containerRef: { current: container },
          onClose: () => {
            closeCalls += 1;
          },
        }),
      { isOpen: true },
    );

    assert.equal(getActiveFocusTrapDepth(), 1);
    const handler = keyListeners[0];
    assert.ok(handler);

    // IME keyCode 229 must not close on Escape or trap Tab
    handler({
      key: 'Escape',
      keyCode: 229,
      isComposing: false,
      defaultPrevented: false,
      preventDefault: () => { prevented += 1; },
      stopPropagation: () => {},
    });
    handler({
      key: 'Tab',
      keyCode: 229,
      isComposing: false,
      defaultPrevented: false,
      preventDefault: () => { prevented += 1; },
    });
    // AltGraph Tab must not be hijacked
    handler({
      key: 'Tab',
      keyCode: 9,
      isComposing: false,
      defaultPrevented: false,
      getModifierState: (mod: string) => mod === 'AltGraph',
      preventDefault: () => { prevented += 1; },
    });
    assert.equal(closeCalls, 0);
    assert.equal(prevented, 0);

    // Close schedules restore rAF; tearing down document & window before callback fires must not throw
    runner.rerender({ isOpen: false });
    assert.equal(getActiveFocusTrapDepth(), 0);
    const pendingRestore = rafQueue[rafQueue.length - 1];
    restoreGlobal('document', origGlobals.document);
    restoreGlobal('window', origGlobals.window);
    assert.doesNotThrow(() => pendingRestore());

    // Unmount with window/document already removed must also not throw
    assert.doesNotThrow(() => runner.unmount());
    delete (globalThis as Record<string, unknown>).HTMLElement;
  });
});

// ---------------------------------------------------------------------------
// 2. useKeyboardShortcuts R74 hardening tests
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R74] useKeyboardShortcuts hardening', () => {
  it('walks composedPath() prefix up to event.target to block shortcuts inside Shadow DOM inputs', () => {
    const innerSpan = { tagName: 'SPAN', parentElement: null };
    const shadowInput = { tagName: 'INPUT', parentElement: null };
    const shadowHost = { tagName: 'DIV', parentElement: null };

    const event = {
      key: 'g',
      target: shadowHost as unknown as EventTarget,
      composedPath: () =>
        [innerSpan, shadowInput, shadowHost] as unknown as EventTarget[],
    };

    assert.equal(shouldIgnoreShortcutEvent(event), true);
    assert.equal(resolveAppShortcut(event), null);
  });

  it('does not scan composedPath() nodes beyond event.target and supports parentNode fallback', () => {
    const textNode = {
      parentElement: null,
      parentNode: { tagName: 'TEXTAREA', parentElement: null },
    };
    assert.equal(isEditableTarget(textNode as unknown as EventTarget), true);

    const button = { tagName: 'BUTTON', parentElement: null };
    const afterTargetInput = { tagName: 'INPUT', parentElement: null };
    const event = {
      key: 't',
      target: button as unknown as EventTarget,
      composedPath: () =>
        [button, afterTargetInput] as unknown as EventTarget[],
    };
    assert.equal(shouldIgnoreShortcutEvent(event), false);
    assert.deepEqual(resolveAppShortcut(event), { type: 'toggle-theme', key: 't' });
  });
});

// ---------------------------------------------------------------------------
// 3. useLiveVoice R74 hardening tests
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R74] useLiveVoice hardening', () => {
  it('guards float32ToPcm16 and pcmToBase64 against non-integer, negative, and non-finite lengths', () => {
    const badLengths = [
      { length: -1 },
      { length: NaN },
      { length: Infinity },
      { length: 2.5 },
    ];
    for (const sample of badLengths) {
      assert.equal(float32ToPcm16(sample as unknown as Float32Array).length, 0);
      assert.equal(pcmToBase64(sample as unknown as Float32Array), '');
    }
  });

  it('sanitizes lang parameter type in resolveLiveVoiceWsUrl', async () => {
    installVoiceMocks();
    const url = await resolveLiveVoiceWsUrl(123 as unknown as string);
    assert.equal(url, 'wss://example.test/live');
    assert.equal(url.includes('lang='), false);
  });

  it('rolls back nextPlayTime when source.start() throws with other queued sources and guards NaN duration', async () => {
    installVoiceMocks();
    const hook = createHookRunner((opts?: UseLiveVoiceOptions) => useLiveVoice(opts), undefined);
    await hook.current.connect();
    const ws = MockWebSocketR74.instances[0];
    ws.emitOpen();

    const chunkB64 = pcm16BufferToBase64(new Int16Array(16).buffer);
    MockAudioContextR74.nextDuration = 0.5;
    ws.emitMessage({ audio: chunkB64 }); // start #1 at 1.02, nextPlayTime = 1.52

    MockAudioContextR74.throwStartOnCall = 2;
    MockAudioContextR74.nextDuration = 1.0;
    ws.emitMessage({ audio: chunkB64 }); // start #2 throws; nextPlayTime must roll back to 1.52

    MockAudioContextR74.throwStartOnCall = -1;
    MockAudioContextR74.nextDuration = NaN;
    ws.emitMessage({ audio: chunkB64 }); // start #3 must start at 1.52 (no 1.0s silent gap)

    assert.equal(MockAudioContextR74.scheduledTimes.length, 2);
    assert.ok(Math.abs(MockAudioContextR74.scheduledTimes[0] - 1.02) < 1e-6);
    assert.ok(Math.abs(MockAudioContextR74.scheduledTimes[1] - 1.52) < 1e-6);

    hook.unmount();
  });

  it('finalizes open transcriptHistory entries on empty final chunk and barge-in interruption', async () => {
    installVoiceMocks();
    const hook = createHookRunner((opts?: UseLiveVoiceOptions) => useLiveVoice(opts), undefined);
    await hook.current.connect();
    const ws = MockWebSocketR74.instances[0];
    ws.emitOpen();

    // Empty finished:true chunk finalizes prior assistant turn
    ws.emitMessage({ outputTranscription: { text: 'First answer', finished: false } });
    ws.emitMessage({ outputTranscription: { text: '', finished: true } });
    ws.emitMessage({ outputTranscription: { text: 'Second answer', finished: true } });

    assert.equal(hook.current.transcriptHistory.length, 2);
    assert.equal(hook.current.transcriptHistory[0].text, 'First answer');
    assert.equal(hook.current.transcriptHistory[0].finished, true);
    assert.equal(hook.current.transcriptHistory[1].text, 'Second answer');

    // Interruption finalizes open assistant turn so next turn does not merge into it
    ws.emitMessage({ outputTranscription: { text: 'Partial reply', finished: false } });
    ws.emitMessage({ interrupted: true });
    ws.emitMessage({ outputTranscription: { text: 'Fresh reply', finished: true } });

    assert.equal(hook.current.transcriptHistory.length, 4);
    assert.equal(hook.current.transcriptHistory[2].text, 'Partial reply');
    assert.equal(hook.current.transcriptHistory[2].finished, true);
    assert.equal(hook.current.transcriptHistory[3].text, 'Fresh reply');

    hook.unmount();
  });

  it('clears stale goAway reconnect timer when manual connect() supersedes it', async () => {
    installVoiceMocks();
    const hook = createHookRunner((opts?: UseLiveVoiceOptions) => useLiveVoice(opts), undefined);
    await hook.current.connect();
    const ws1 = MockWebSocketR74.instances[0];
    ws1.emitOpen();
    await hook.current.startRecording();
    assert.equal(hook.current.isRecording, true);

    // Trigger goAway with a long reconnect delay, then close ws1
    ws1.emitMessage({ goAway: { timeLeft: '30s' } }); // 2000ms timer
    ws1.emitClose();
    assert.equal(hook.current.isReconnecting, true);

    // Manual connect supersedes the stale 2000ms timer
    await hook.current.connect();
    const ws2 = MockWebSocketR74.instances[1];
    assert.ok(ws2);

    // If ws2 closes immediately, stale timer must NOT prevent cleanup of isReconnecting & recording
    ws2.emitClose();
    assert.equal(hook.current.isReconnecting, false);
    assert.equal(hook.current.isRecording, false);

    hook.unmount();
  });
});

// ---------------------------------------------------------------------------
// 4. public/pcm-capture-worklet.js R74 hardening tests
// ---------------------------------------------------------------------------

interface WorkletInstanceR74 {
  buffer: Int16Array | null;
  bufferSize: number;
  offset: number;
  stopped: boolean;
  flush: () => void;
  port: {
    onmessage: ((event: { data?: unknown } | null) => void) | null;
    postMessage: (buffer: ArrayBuffer, transfer?: unknown[]) => void;
  };
  process: (inputs: unknown) => boolean;
}

function loadWorklet(onPost?: (proc: WorkletInstanceR74) => void): WorkletInstanceR74 {
  const source = fs.readFileSync(path.join(process.cwd(), 'public', 'pcm-capture-worklet.js'), 'utf8');
  let RegisteredCtor: (new (opts?: unknown) => WorkletInstanceR74) | null = null;
  let instance!: WorkletInstanceR74;

  class MockAudioWorkletProcessor {
    port: WorkletInstanceR74['port'];
    constructor() {
      this.port = {
        onmessage: null,
        postMessage: () => {
          onPost?.(instance);
        },
      };
    }
  }

  const context = vm.createContext({
    AudioWorkletProcessor: MockAudioWorkletProcessor,
    registerProcessor(_name: string, ctor: new (opts?: unknown) => WorkletInstanceR74) {
      RegisteredCtor = ctor;
    },
    Int16Array,
    Math,
    Number,
  });

  vm.runInContext(source, context, { filename: 'pcm-capture-worklet.js' });
  assert.ok(RegisteredCtor);
  instance = new (RegisteredCtor as new (opts?: unknown) => WorkletInstanceR74)({
    processorOptions: { bufferSize: 256 },
  });
  return instance;
}

describe('[BFBS-HARDEN-R74] public/pcm-capture-worklet.js hardening', () => {
  it('ignores non-object primitive inputs/channels such as strings without writing bogus frames', () => {
    const proc = loadWorklet();
    assert.equal(proc.process(['abc']), true);
    assert.equal(proc.process([['xyz']]), true);
    assert.equal(proc.offset, 0);
  });

  it('stops cleanly without crashing when stop message fires re-entrantly during port.postMessage', () => {
    const proc = loadWorklet((instance) => {
      instance.port.onmessage?.({ data: { type: 'stop' } });
    });

    const oversized = new Float32Array(300).fill(0.25);
    let keepGoing = true;
    assert.doesNotThrow(() => {
      keepGoing = proc.process([[oversized]]);
    });
    assert.equal(keepGoing, false);
    assert.equal(proc.stopped, true);
    assert.equal(proc.buffer, null);
  });

  it('recovers safely when internal buffer is corrupted without a backing ArrayBuffer', () => {
    const proc = loadWorklet();
    (proc as unknown as { buffer: unknown }).buffer = {};
    assert.doesNotThrow(() => proc.flush());
    assert.equal(proc.offset, 0);
    assert.ok(proc.buffer instanceof Int16Array);

    (proc as unknown as { buffer: unknown }).buffer = {};
    assert.doesNotThrow(() => proc.process([[new Float32Array([0.5])]]));
    assert.equal(proc.offset, 1);
  });
});
