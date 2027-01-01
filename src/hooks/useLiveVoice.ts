import { useState, useRef, useEffect, useCallback } from 'react';

export const INPUT_SAMPLE_RATE = 16000;
export const OUTPUT_SAMPLE_RATE = 24000;
export const WORKLET_MODULE_URL = '/pcm-capture-worklet.js';
export const WORKLET_PROCESSOR_NAME = 'pcm-capture-processor';
export const DEFAULT_PLAYBACK_LOOKAHEAD_SEC = 0.02;
const MAX_TRANSCRIPT_HISTORY = 40;
const MAX_GO_AWAY_RECONNECTS = 3;
const WS_CONNECTING_STATE = 0;
const WS_OPEN_STATE = 1;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;

function getWsStateConstant(name: 'CONNECTING' | 'OPEN' | 'CLOSING' | 'CLOSED', fallback: number): number {
  if (typeof WebSocket !== 'undefined' && typeof WebSocket[name] === 'number') {
    return WebSocket[name];
  }
  return fallback;
}

function isWebSocketOpen(ws: WebSocket | null | undefined): boolean {
  return Boolean(ws && ws.readyState === getWsStateConstant('OPEN', WS_OPEN_STATE));
}

function isWebSocketOpenOrConnecting(ws: WebSocket | null | undefined): boolean {
  if (!ws) return false;
  return (
    ws.readyState === getWsStateConstant('OPEN', WS_OPEN_STATE) ||
    ws.readyState === getWsStateConstant('CONNECTING', WS_CONNECTING_STATE)
  );
}

export type VoiceCaptureMode = 'idle' | 'worklet' | 'script-processor';

export interface LiveVoiceTranscriptEntry {
  role: 'user' | 'assistant';
  text: string;
  finished: boolean;
  timestamp: number;
}

export interface UseLiveVoiceOptions {
  lang?: 'en' | 'fr' | 'nl';
  workletUrl?: string;
}

let cachedVoiceWsBaseUrl: string | undefined;

export async function resolveLiveVoiceWsUrl(
  lang?: string,
  signal?: AbortSignal
): Promise<string> {
  if (cachedVoiceWsBaseUrl === undefined && typeof fetch === 'function' && !signal?.aborted) {
    let fetchSignal: AbortSignal | undefined;
    let cleanupSignal: (() => void) | undefined;
    const hasTimeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
    if (signal && typeof AbortController !== 'undefined') {
      const controller = new AbortController();
      const onOuterAbort = () => controller.abort();
      signal.addEventListener('abort', onOuterAbort, { once: true });
      const timer = setTimeout(() => controller.abort(), 1500);
      fetchSignal = controller.signal;
      cleanupSignal = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onOuterAbort);
      };
    } else if (hasTimeout) {
      fetchSignal = AbortSignal.timeout(1500);
    } else if (signal) {
      fetchSignal = signal;
    }
    try {
      const res = await fetch('/api/voice-config', {
        signal: fetchSignal,
      });
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data.wsUrl === 'string') {
          const trimmed = data.wsUrl.trim();
          if (trimmed && !CONTROL_CHAR_RE.test(trimmed)) {
            try {
              const parsed = new URL(trimmed);
              const isSecurePage = typeof window !== 'undefined' && window.location?.protocol === 'https:';
              const isLoopback =
                parsed.hostname === 'localhost' ||
                parsed.hostname === '127.0.0.1' ||
                parsed.hostname === '[::1]';
              const protocolOk =
                parsed.protocol === 'wss:' ||
                (parsed.protocol === 'ws:' && (!isSecurePage || isLoopback));
              if (
                protocolOk &&
                parsed.host &&
                !parsed.username &&
                !parsed.password &&
                !/^wss?:\/\/[^/?#]*@/i.test(trimmed) &&
                !parsed.hash
              ) {
                cachedVoiceWsBaseUrl = parsed.href;
              }
            } catch {
              // Ignore malformed wsUrl; fall back to same-origin /live for this attempt.
            }
          }
        }
      }
    } catch {
      // Do not cache transient failures; fall back to same-origin /live for this attempt.
    } finally {
      cleanupSignal?.();
    }
  }

  const protocol = typeof window !== 'undefined' && window.location?.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = typeof window !== 'undefined' && window.location?.host ? window.location.host : 'localhost';
  const baseUrl = cachedVoiceWsBaseUrl || `${protocol}//${host}/live`;
  const cleanLang = typeof lang === 'string' ? lang.trim() : '';
  if (!cleanLang) {
    return baseUrl;
  }
  const sep = !baseUrl.includes('?')
    ? '?'
    : baseUrl.endsWith('?') || baseUrl.endsWith('&')
      ? ''
      : '&';
  return `${baseUrl}${sep}lang=${encodeURIComponent(cleanLang)}`;
}

/**
 * Convert Float32 mono audio samples [-1, 1] to 16-bit signed little-endian PCM.
 */
export function float32ToPcm16(pcmData: Float32Array): Int16Array {
  if (!pcmData || typeof pcmData.length !== 'number' || !Number.isSafeInteger(pcmData.length) || pcmData.length <= 0) {
    return new Int16Array(0);
  }
  const out = new Int16Array(pcmData.length);
  for (let i = 0; i < pcmData.length; i++) {
    const raw = pcmData[i];
    const s = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/**
 * Encode an ArrayBuffer of PCM16 little-endian bytes to base64.
 */
export function pcm16BufferToBase64(buffer: ArrayBuffer): string {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength === 0) {
    return '';
  }
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Convert Float32 mono audio samples [-1, 1] directly to base64 PCM16 little-endian.
 */
export function pcmToBase64(pcmData: Float32Array): string {
  if (!pcmData || typeof pcmData.length !== 'number' || !Number.isSafeInteger(pcmData.length) || pcmData.length <= 0) {
    return '';
  }
  const buffer = new ArrayBuffer(pcmData.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < pcmData.length; i++) {
    const raw = pcmData[i];
    const s = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    view.setInt16(i * 2, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
  }
  return pcm16BufferToBase64(buffer);
}

/**
 * Decode a base64-encoded 16-bit little-endian PCM payload into Float32 samples [-1, 1].
 */
export function base64ToPcmFloat32(base64Audio: string): Float32Array {
  if (!base64Audio || typeof base64Audio !== 'string') {
    return new Float32Array(0);
  }
  let binary: string;
  try {
    binary = atob(base64Audio);
  } catch {
    return new Float32Array(0);
  }
  const sampleCount = Math.floor(binary.length / 2);
  const bytes = new Uint8Array(sampleCount * 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const dataView = new DataView(bytes.buffer);
  const channelData = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    channelData[i] = dataView.getInt16(i * 2, true) / 32768.0;
  }
  return channelData;
}

/**
 * Compute the gapless Web Audio schedule time for the next PCM buffer.
 * Keeps consecutive chunks stitched seamlessly while adding a small lookahead
 * margin when starting from an idle/underrun playback cursor.
 */
export function computeNextPlayTime(
  currentTime: number,
  nextPlayTime: number,
  lookaheadSec: number = DEFAULT_PLAYBACK_LOOKAHEAD_SEC
): number {
  const safeCurrent = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
  const safeLookahead = Number.isFinite(lookaheadSec)
    ? Math.max(0, lookaheadSec)
    : DEFAULT_PLAYBACK_LOOKAHEAD_SEC;
  const minStart = safeCurrent + safeLookahead;
  if (!Number.isFinite(nextPlayTime) || nextPlayTime <= safeCurrent) {
    return minStart;
  }
  return Math.max(nextPlayTime, safeCurrent);
}

/**
 * Parse a Gemini Live `goAway.timeLeft` duration string (e.g. "30s", "1.5s", "500ms")
 * into a safe client-side reconnect delay in milliseconds.
 */
export function parseGoAwayDelayMs(timeLeft?: string | null): number {
  if (!timeLeft || typeof timeLeft !== 'string') {
    return 400;
  }
  const trimmed = timeLeft.trim().toLowerCase();
  const msMatch = trimmed.match(/^(\d+(?:\.\d+)?)ms$/);
  if (msMatch) {
    const ms = Number(msMatch[1]);
    return Number.isFinite(ms) ? Math.max(150, Math.min(1500, Math.round(ms * 0.25))) : 400;
  }
  const secMatch = trimmed.match(/^(\d+(?:\.\d+)?)s$/);
  if (secMatch) {
    const sec = Number(secMatch[1]);
    if (Number.isFinite(sec)) {
      // Reconnect proactively with a short grace window so in-flight audio finishes cleanly
      return Math.max(250, Math.min(2000, Math.round(sec * 100)));
    }
  }
  return 400;
}

/**
 * Merge an incremental transcription chunk into the active turn buffer.
 */
export function mergeTranscriptChunk(previous: string, incoming: string): string {
  const safePrevious = typeof previous === 'string' ? previous : '';
  const cleanIncoming = typeof incoming === 'string' ? incoming.trim() : '';
  if (!cleanIncoming) return safePrevious;
  if (!safePrevious) return cleanIncoming;
  if (cleanIncoming.startsWith(safePrevious)) return cleanIncoming;
  const needsSpace = !/[\s\n]$/.test(safePrevious) && !/^[,.;:!?]/.test(cleanIncoming);
  return needsSpace ? `${safePrevious} ${cleanIncoming}` : `${safePrevious}${cleanIncoming}`;
}

/**
 * Synchronously advance a transcription turn buffer ref pair with an incoming chunk.
 * Resets the turn text only when the previous chunk already finished the prior turn,
 * preventing a final chunk (`finished: true`) from discarding earlier chunks in the same turn.
 */
export function applyTranscriptTurnChunk(
  textRef: { current: string },
  finishedRef: { current: boolean },
  incomingText: string,
  finished: boolean
): string {
  const hasTextRef = Boolean(textRef && typeof textRef === 'object');
  const hasFinishedRef = Boolean(finishedRef && typeof finishedRef === 'object');
  const wasFinished = hasFinishedRef ? Boolean(finishedRef.current) : false;
  const currentText = hasTextRef && typeof textRef.current === 'string' ? textRef.current : '';
  const base = wasFinished ? '' : currentText;
  const merged = mergeTranscriptChunk(base, incomingText);
  if (hasTextRef) {
    textRef.current = merged;
  }
  if (hasFinishedRef) {
    finishedRef.current = Boolean(finished);
  }
  return merged;
}

function closeAudioContextSafely(ctx: AudioContext | null | undefined): void {
  if (!ctx || ctx.state === 'closed' || typeof ctx.close !== 'function') return;
  try {
    const res = ctx.close();
    if (res && typeof res.catch === 'function') {
      res.catch(() => {});
    }
  } catch {
    // Ignore close errors during idempotent teardown
  }
}

function closeWebSocketSafely(
  ws: WebSocket | null | undefined,
  code: number,
  reason: string
): void {
  if (!ws) return;
  try {
    ws.onopen = null;
    ws.onerror = null;
    ws.onmessage = null;
    ws.onclose = null;
  } catch {
    // Ignore handler cleanup errors
  }
  try {
    const closingState = getWsStateConstant('CLOSING', 2);
    const closedState = getWsStateConstant('CLOSED', 3);
    if (ws.readyState !== closingState && ws.readyState !== closedState) {
      ws.close(code, reason);
    }
  } catch {
    // Ignore close errors during idempotent teardown
  }
}

function stopMediaStreamSafely(stream: MediaStream | null | undefined): void {
  if (!stream || typeof stream.getTracks !== 'function') return;
  let tracks: MediaStreamTrack[];
  try {
    tracks = stream.getTracks();
  } catch {
    return;
  }
  if (!Array.isArray(tracks)) return;
  for (const track of tracks) {
    try {
      track.stop();
    } catch {
      // Continue stopping remaining tracks
    }
  }
}

export function useLiveVoice(options?: UseLiveVoiceOptions) {
  const lang = options?.lang;
  const workletUrl = options?.workletUrl || WORKLET_MODULE_URL;

  const [isConnected, setIsConnected] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [captureMode, setCaptureMode] = useState<VoiceCaptureMode>('idle');
  const [transcript, setTranscript] = useState<string>('');
  const [inputTranscript, setInputTranscript] = useState<string>('');
  const [outputTranscript, setOutputTranscript] = useState<string>('');
  const [transcriptHistory, setTranscriptHistory] = useState<LiveVoiceTranscriptEntry[]>([]);
  const [goAwayNotice, setGoAwayNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Gapless 24kHz PCM playback queue state
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);

  // Transcript turn buffers & reconnect lifecycle refs
  const inputTurnTextRef = useRef<string>('');
  const outputTurnTextRef = useRef<string>('');
  const inputTurnFinishedRef = useRef<boolean>(false);
  const outputTurnFinishedRef = useRef<boolean>(false);
  const manualDisconnectRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const resumeRecordingAfterReconnectRef = useRef<boolean>(false);
  const isRecordingRef = useRef<boolean>(false);
  const isStartingRecordingRef = useRef<boolean>(false);
  const recordingGenRef = useRef<number>(0);
  const connectGenRef = useRef<number>(0);
  const voiceConfigAbortRef = useRef<AbortController | null>(null);

  const ensureOutputAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined' || !isMountedRef.current) return null;
    const AudioCtxCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return null;
    if (!outputAudioCtxRef.current || outputAudioCtxRef.current.state === 'closed') {
      try {
        outputAudioCtxRef.current = new AudioCtxCtor({ sampleRate: OUTPUT_SAMPLE_RATE });
      } catch {
        try {
          outputAudioCtxRef.current = new AudioCtxCtor();
        } catch {
          return null;
        }
      }
      nextPlayTimeRef.current = 0;
    }
    if (outputAudioCtxRef.current.state === 'suspended' && typeof outputAudioCtxRef.current.resume === 'function') {
      try {
        const res = outputAudioCtxRef.current.resume();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // Ignore synchronous resume failures
      }
    }
    return outputAudioCtxRef.current;
  }, []);

  /**
   * Immediately halt all scheduled/playing AudioBufferSourceNodes (barge-in interruption)
   * and reset the gapless playback queue cursor.
   */
  const stopAllPlayback = useCallback(() => {
    const sources = activeSourcesRef.current;
    activeSourcesRef.current = [];
    for (const source of sources) {
      try {
        source.onended = null;
      } catch {}
      try {
        source.stop();
      } catch {
        // Ignore nodes that have already stopped
      }
      try {
        source.disconnect();
      } catch {
        // Ignore nodes that are already disconnected
      }
    }
    nextPlayTimeRef.current = 0;
    if (isMountedRef.current) {
      setIsSpeaking(false);
    }
  }, []);

  /**
   * Schedule a 24kHz mono 16-bit PCM chunk onto the gapless Web Audio playback queue.
   */
  const playAudioChunk = useCallback(
    (base64Audio: string) => {
      if (!isMountedRef.current || !base64Audio) return;
      const audioCtx = ensureOutputAudioContext();
      if (!audioCtx || audioCtx.state === 'closed') return;

      const channelData = base64ToPcmFloat32(base64Audio);
      if (channelData.length === 0) return;

      let buffer: AudioBuffer;
      let source: AudioBufferSourceNode;
      try {
        buffer = audioCtx.createBuffer(1, channelData.length, OUTPUT_SAMPLE_RATE);
        buffer.getChannelData(0).set(channelData);
        source = audioCtx.createBufferSource();
        source.buffer = buffer;
        source.connect(audioCtx.destination);
      } catch {
        return;
      }

      const prevNextPlayTime = nextPlayTimeRef.current;
      const startAt = computeNextPlayTime(audioCtx.currentTime, prevNextPlayTime);
      const safeDuration =
        Number.isFinite(buffer.duration) && buffer.duration > 0 ? buffer.duration : 0;
      nextPlayTimeRef.current = startAt + safeDuration;

      activeSourcesRef.current.push(source);
      if (isMountedRef.current) {
        setIsSpeaking(true);
      }

      source.onended = () => {
        const idx = activeSourcesRef.current.indexOf(source);
        if (idx !== -1) {
          activeSourcesRef.current.splice(idx, 1);
        }
        try {
          source.disconnect();
        } catch {
          // Already disconnected
        }
        if (activeSourcesRef.current.length === 0) {
          nextPlayTimeRef.current = 0;
          if (isMountedRef.current) {
            setIsSpeaking(false);
          }
        }
      };

      try {
        source.start(startAt);
      } catch {
        const idx = activeSourcesRef.current.indexOf(source);
        if (idx !== -1) {
          activeSourcesRef.current.splice(idx, 1);
        }
        try {
          source.onended = null;
        } catch {}
        try {
          source.disconnect();
        } catch {}
        if (activeSourcesRef.current.length === 0) {
          nextPlayTimeRef.current = 0;
          if (isMountedRef.current) {
            setIsSpeaking(false);
          }
        } else {
          nextPlayTimeRef.current = prevNextPlayTime;
        }
      }
    },
    [ensureOutputAudioContext]
  );

  const stopRecording = useCallback(() => {
    recordingGenRef.current += 1;
    isStartingRecordingRef.current = false;
    if (workletNodeRef.current) {
      try {
        if (workletNodeRef.current.port) {
          workletNodeRef.current.port.onmessage = null;
          if (typeof workletNodeRef.current.port.postMessage === 'function') {
            workletNodeRef.current.port.postMessage({ type: 'stop' });
          }
        }
      } catch {}
      try {
        workletNodeRef.current.disconnect();
      } catch {}
      workletNodeRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
      } catch {}
      try {
        processorRef.current.disconnect();
      } catch {}
      processorRef.current = null;
    }
    if (silentGainRef.current) {
      try {
        silentGainRef.current.disconnect();
      } catch {}
      silentGainRef.current = null;
    }
    if (micSourceRef.current) {
      try {
        micSourceRef.current.disconnect();
      } catch {}
      micSourceRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      closeAudioContextSafely(inputAudioCtxRef.current);
      inputAudioCtxRef.current = null;
    }
    if (streamRef.current) {
      stopMediaStreamSafely(streamRef.current);
      streamRef.current = null;
    }
    isRecordingRef.current = false;
    if (isMountedRef.current) {
      setIsRecording(false);
      setCaptureMode('idle');
    }
  }, []);

  const startRecording = useCallback(async () => {
    const activeWs = wsRef.current;
    if (!isMountedRef.current || manualDisconnectRef.current) return;
    if (!isWebSocketOpen(activeWs)) return;
    if (isRecordingRef.current || isStartingRecordingRef.current) return;

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setError('Microphone API unavailable in this browser or context.');
      return;
    }

    isStartingRecordingRef.current = true;
    const recGen = ++recordingGenRef.current;
    let localStream: MediaStream | null = null;
    let streamOwnedByRef = false;
    let localInputCtx: AudioContext | null = null;
    let inputCtxOwnedByRef = false;

    const cleanupLocalOnly = () => {
      if (localInputCtx && !inputCtxOwnedByRef) {
        closeAudioContextSafely(localInputCtx);
        localInputCtx = null;
      }
      if (localStream && !streamOwnedByRef) {
        stopMediaStreamSafely(localStream);
        localStream = null;
      }
    };

    const isStale = () =>
      !isMountedRef.current ||
      manualDisconnectRef.current ||
      recGen !== recordingGenRef.current ||
      wsRef.current !== activeWs ||
      !isWebSocketOpen(activeWs);

    try {
      setError(null);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      localStream = stream;
      if (isStale()) {
        cleanupLocalOnly();
        return;
      }
      streamRef.current = stream;
      streamOwnedByRef = true;

      const AudioCtxCtor =
        typeof window !== 'undefined'
          ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
          : undefined;
      if (!AudioCtxCtor) {
        if (isMountedRef.current) {
          setError('Web Audio API unavailable in this browser.');
        }
        stopRecording();
        return;
      }

      let inputCtx: AudioContext;
      try {
        inputCtx = new AudioCtxCtor({ sampleRate: INPUT_SAMPLE_RATE });
      } catch {
        inputCtx = new AudioCtxCtor();
      }
      localInputCtx = inputCtx;
      if (inputCtx.state === 'suspended' && typeof inputCtx.resume === 'function') {
        await inputCtx.resume();
      }
      if (isStale()) {
        cleanupLocalOnly();
        if (streamRef.current === stream) {
          stopRecording();
        }
        return;
      }
      inputAudioCtxRef.current = inputCtx;
      inputCtxOwnedByRef = true;
      ensureOutputAudioContext();

      const source = inputCtx.createMediaStreamSource(stream);
      micSourceRef.current = source;

      const sendPcmBase64 = (base64: string) => {
        if (isWebSocketOpen(wsRef.current) && base64) {
          try {
            wsRef.current!.send(JSON.stringify({ audio: base64 }));
          } catch {
            // Ignore transient send failures as socket closes
          }
        }
      };

      // Primary path: AudioWorkletNode off-main-thread capture
      let workletAttached = false;
      if (typeof AudioWorkletNode !== 'undefined' && inputCtx.audioWorklet) {
        let localWorkletNode: AudioWorkletNode | null = null;
        try {
          await inputCtx.audioWorklet.addModule(workletUrl);
          if (isStale() || inputAudioCtxRef.current !== inputCtx) {
            if (inputAudioCtxRef.current === inputCtx) {
              stopRecording();
            }
            return;
          }
          const workletNode = new AudioWorkletNode(inputCtx, WORKLET_PROCESSOR_NAME, {
            numberOfInputs: 1,
            numberOfOutputs: 0,
            channelCount: 1,
            processorOptions: { bufferSize: 2048 },
          });
          localWorkletNode = workletNode;
          if (!workletNode.port) {
            throw new Error('AudioWorkletNode port unavailable');
          }
          workletNode.port.onmessage = (event: MessageEvent) => {
            if (event?.data instanceof ArrayBuffer && event.data.byteLength > 0) {
              sendPcmBase64(pcm16BufferToBase64(event.data));
            }
          };
          source.connect(workletNode);
          workletNodeRef.current = workletNode;
          localWorkletNode = null;
          if (isMountedRef.current) {
            setCaptureMode('worklet');
          }
          workletAttached = true;
        } catch (workletErr) {
          if (localWorkletNode) {
            try {
              if (localWorkletNode.port) {
                localWorkletNode.port.onmessage = null;
              }
            } catch {}
            try {
              localWorkletNode.disconnect();
            } catch {}
            localWorkletNode = null;
          }
          console.warn('AudioWorklet unavailable, falling back to ScriptProcessorNode:', workletErr);
        }
      }

      if (isStale() || inputAudioCtxRef.current !== inputCtx) {
        if (inputAudioCtxRef.current === inputCtx) {
          stopRecording();
        }
        return;
      }

      // Fallback path: ScriptProcessorNode routed into a muted GainNode to prevent speaker echo
      if (!workletAttached) {
        if (typeof inputCtx.createScriptProcessor !== 'function') {
          if (isMountedRef.current) {
            setError('Audio capture is not supported in this browser.');
          }
          stopRecording();
          return;
        }
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        const silentGain = inputCtx.createGain();
        silentGain.gain.value = 0;

        processor.onaudioprocess = (e) => {
          const channelData = e?.inputBuffer?.getChannelData?.(0);
          if (channelData && isWebSocketOpen(wsRef.current)) {
            sendPcmBase64(pcmToBase64(channelData));
          }
        };

        try {
          source.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(inputCtx.destination);
        } catch (wireErr) {
          try {
            processor.onaudioprocess = null;
          } catch {}
          try {
            processor.disconnect();
          } catch {}
          try {
            silentGain.disconnect();
          } catch {}
          throw wireErr;
        }
        processorRef.current = processor;
        silentGainRef.current = silentGain;
        if (isMountedRef.current) {
          setCaptureMode('script-processor');
        }
      }

      isRecordingRef.current = true;
      if (isMountedRef.current) {
        setIsRecording(true);
      }
    } catch (e) {
      console.error('Error accessing microphone', e);
      cleanupLocalOnly();
      if (recGen === recordingGenRef.current) {
        if (isMountedRef.current) {
          setError('Microphone access denied or unavailable.');
        }
        stopRecording();
      }
    } finally {
      if (recGen === recordingGenRef.current) {
        isStartingRecordingRef.current = false;
      }
    }
  }, [ensureOutputAudioContext, stopRecording, workletUrl]);

  const appendTranscriptHistory = useCallback(
    (role: 'user' | 'assistant', text: string, finished: boolean, separateTurn = false) => {
      if (!isMountedRef.current || typeof text !== 'string') return;
      const clean = text.trim();
      if (!clean) {
        if (finished) {
          setTranscriptHistory((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === role && !last.finished) {
              return [...prev.slice(0, -1), { ...last, finished: true }];
            }
            return prev;
          });
        }
        return;
      }
      setTranscriptHistory((prev) => {
        const last = prev[prev.length - 1];
        if (!separateTurn && last && last.role === role && !last.finished) {
          const updated: LiveVoiceTranscriptEntry = {
            ...last,
            text: mergeTranscriptChunk(last.text, clean),
            finished,
            timestamp: Date.now(),
          };
          return [...prev.slice(0, -1), updated];
        }
        const nextEntry: LiveVoiceTranscriptEntry = {
          role,
          text: clean,
          finished,
          timestamp: Date.now(),
        };
        const base =
          separateTurn && last && last.role === role && !last.finished
            ? [...prev.slice(0, -1), { ...last, finished: true }]
            : prev;
        return [...base.slice(-(MAX_TRANSCRIPT_HISTORY - 1)), nextEntry];
      });
    },
    []
  );

  const connectInternal = useCallback(async () => {
    if (!isMountedRef.current) return;
    if (isWebSocketOpenOrConnecting(wsRef.current)) {
      return;
    }

    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    const attemptGen = ++connectGenRef.current;

    try {
      setError(null);
      manualDisconnectRef.current = false;

      if (typeof WebSocket === 'undefined') {
        resumeRecordingAfterReconnectRef.current = false;
        stopRecording();
        setIsReconnecting(false);
        setError('WebSocket is unavailable in this browser.');
        return;
      }

      ensureOutputAudioContext();

      voiceConfigAbortRef.current?.abort();
      const configAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
      voiceConfigAbortRef.current = configAbort;
      let wsUrl: string;
      try {
        wsUrl = await resolveLiveVoiceWsUrl(lang, configAbort?.signal);
      } finally {
        if (voiceConfigAbortRef.current === configAbort) {
          voiceConfigAbortRef.current = null;
        }
      }
      if (
        !isMountedRef.current ||
        manualDisconnectRef.current ||
        attemptGen !== connectGenRef.current ||
        isWebSocketOpenOrConnecting(wsRef.current)
      ) {
        return;
      }
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws || !isMountedRef.current) return;
        setIsConnected(true);
        setIsReconnecting(false);
        setGoAwayNotice(null);
        reconnectAttemptsRef.current = 0;

        if (resumeRecordingAfterReconnectRef.current) {
          resumeRecordingAfterReconnectRef.current = false;
          startRecording().catch(() => {});
        }
      };

      ws.onerror = () => {
        if (wsRef.current !== ws || !isMountedRef.current) return;
        setError('Live voice connection interrupted.');
      };

      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        wsRef.current = null;
        if (!isMountedRef.current) return;
        setIsConnected(false);
        stopAllPlayback();

        if (reconnectTimerRef.current === null) {
          resumeRecordingAfterReconnectRef.current = false;
          setIsReconnecting(false);
          stopRecording();
        }
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws || !isMountedRef.current) return;
        if (typeof event?.data !== 'string') return;
        try {
          const msg = JSON.parse(event.data);
          if (!msg || typeof msg !== 'object') return;

          if (msg.interrupted) {
            stopAllPlayback();
            outputTurnFinishedRef.current = true;
            setTranscriptHistory((prev) => {
              const last = prev[prev.length - 1];
              if (last && last.role === 'assistant' && !last.finished) {
                return [...prev.slice(0, -1), { ...last, finished: true }];
              }
              return prev;
            });
          }

          if (typeof msg.audio === 'string' && msg.audio.length > 0) {
            playAudioChunk(msg.audio);
          }

          if (msg.inputTranscription && typeof msg.inputTranscription.text === 'string') {
            const incomingText = msg.inputTranscription.text;
            const finished = Boolean(msg.inputTranscription.finished);
            const merged = applyTranscriptTurnChunk(
              inputTurnTextRef,
              inputTurnFinishedRef,
              incomingText,
              finished
            );
            setInputTranscript(merged);
            setTranscript(merged);
            appendTranscriptHistory('user', incomingText, finished);
          }

          if (msg.outputTranscription && typeof msg.outputTranscription.text === 'string') {
            const incomingText = msg.outputTranscription.text;
            const finished = Boolean(msg.outputTranscription.finished);
            const merged = applyTranscriptTurnChunk(
              outputTurnTextRef,
              outputTurnFinishedRef,
              incomingText,
              finished
            );
            setOutputTranscript(merged);
            setTranscript(merged);
            appendTranscriptHistory('assistant', incomingText, finished);
          }

          if (msg.goAway) {
            const timeLeft = typeof msg.goAway.timeLeft === 'string' ? msg.goAway.timeLeft : null;
            if (manualDisconnectRef.current) return;

            if (reconnectAttemptsRef.current >= MAX_GO_AWAY_RECONNECTS) {
              if (reconnectTimerRef.current) {
                clearTimeout(reconnectTimerRef.current);
                reconnectTimerRef.current = null;
              }
              resumeRecordingAfterReconnectRef.current = false;
              if (!isWebSocketOpen(wsRef.current)) {
                stopRecording();
              }
              setGoAwayNotice('Voice session time limit reached. Click Connect to start a fresh session.');
              setIsReconnecting(false);
              return;
            }

            reconnectAttemptsRef.current += 1;
            const delayMs = parseGoAwayDelayMs(timeLeft);
            resumeRecordingAfterReconnectRef.current = isRecordingRef.current;
            setIsReconnecting(true);
            setGoAwayNotice(
              timeLeft
                ? `Voice session rotating (${timeLeft} remaining) — reconnecting seamlessly...`
                : 'Voice session rotating — reconnecting seamlessly...'
            );

            if (reconnectTimerRef.current) {
              clearTimeout(reconnectTimerRef.current);
            }
            reconnectTimerRef.current = setTimeout(() => {
              reconnectTimerRef.current = null;
              if (!isMountedRef.current || manualDisconnectRef.current || attemptGen !== connectGenRef.current) return;
              if (wsRef.current && wsRef.current !== ws) return;
              const shouldResume = isRecordingRef.current;
              resumeRecordingAfterReconnectRef.current = shouldResume;
              if (shouldResume) {
                stopRecording();
              }
              stopAllPlayback();
              if (wsRef.current === ws) {
                closeWebSocketSafely(ws, 1000, 'Graceful goAway reconnect');
                wsRef.current = null;
              }
              connectInternal().catch(() => {});
            }, delayMs);
          }
        } catch {
          // Ignore malformed server frames safely
        }
      };
    } catch (e) {
      console.error('Failed to connect to live voice WebSocket:', e);
      resumeRecordingAfterReconnectRef.current = false;
      if (!wsRef.current) {
        stopRecording();
      }
      if (isMountedRef.current) {
        setError('Unable to establish live voice session.');
        setIsReconnecting(false);
      }
    }
  }, [appendTranscriptHistory, ensureOutputAudioContext, lang, playAudioChunk, startRecording, stopAllPlayback, stopRecording]);

  const connect = useCallback(async () => {
    if (isWebSocketOpenOrConnecting(wsRef.current)) {
      return;
    }
    reconnectAttemptsRef.current = 0;
    resumeRecordingAfterReconnectRef.current = false;
    await connectInternal();
  }, [connectInternal]);

  const disconnect = useCallback(() => {
    connectGenRef.current += 1;
    recordingGenRef.current += 1;
    voiceConfigAbortRef.current?.abort();
    voiceConfigAbortRef.current = null;
    manualDisconnectRef.current = true;
    resumeRecordingAfterReconnectRef.current = false;
    inputTurnFinishedRef.current = true;
    outputTurnFinishedRef.current = true;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      closeWebSocketSafely(wsRef.current, 1000, 'Client disconnect');
      wsRef.current = null;
    }
    stopAllPlayback();
    stopRecording();
    if (outputAudioCtxRef.current) {
      closeAudioContextSafely(outputAudioCtxRef.current);
      outputAudioCtxRef.current = null;
    }
    if (isMountedRef.current) {
      setIsConnected(false);
      setIsReconnecting(false);
      setGoAwayNotice(null);
    }
  }, [stopAllPlayback, stopRecording]);

  const sendTextMessage = useCallback((text: string) => {
    if (typeof text !== 'string') return;
    const clean = text.trim();
    if (!clean) return;
    if (isWebSocketOpen(wsRef.current)) {
      try {
        wsRef.current!.send(JSON.stringify({ text: clean }));
      } catch {
        if (isMountedRef.current) {
          setError('Live voice connection interrupted.');
        }
        return;
      }
      inputTurnTextRef.current = clean;
      inputTurnFinishedRef.current = true;
      if (!isMountedRef.current) return;
      setInputTranscript(clean);
      setTranscript(clean);
      appendTranscriptHistory('user', clean, true, true);
    }
  }, [appendTranscriptHistory]);

  const clearTranscripts = useCallback(() => {
    inputTurnTextRef.current = '';
    outputTurnTextRef.current = '';
    inputTurnFinishedRef.current = false;
    outputTurnFinishedRef.current = false;
    if (!isMountedRef.current) return;
    setTranscript('');
    setInputTranscript('');
    setOutputTranscript('');
    setTranscriptHistory([]);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      disconnect();
    };
  }, [disconnect]);

  return {
    isConnected,
    isRecording,
    isSpeaking,
    isReconnecting,
    captureMode,
    transcript,
    inputTranscript,
    outputTranscript,
    transcriptHistory,
    goAwayNotice,
    error,
    connect,
    disconnect,
    startRecording,
    stopRecording,
    stopAllPlayback,
    sendTextMessage,
    clearTranscripts,
  };
}
