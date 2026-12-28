import { useState, useRef, useEffect, useCallback } from 'react';

export const INPUT_SAMPLE_RATE = 16000;
export const OUTPUT_SAMPLE_RATE = 24000;
export const WORKLET_MODULE_URL = '/pcm-capture-worklet.js';
export const WORKLET_PROCESSOR_NAME = 'pcm-capture-processor';
export const DEFAULT_PLAYBACK_LOOKAHEAD_SEC = 0.02;
const MAX_TRANSCRIPT_HISTORY = 40;
const MAX_GO_AWAY_RECONNECTS = 3;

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

let cachedVoiceWsBaseUrl: string | null | undefined;

export async function resolveLiveVoiceWsUrl(lang?: string): Promise<string> {
  if (cachedVoiceWsBaseUrl === undefined) {
    let resolved: string | null = null;
    if (typeof fetch === 'function') {
      try {
        const res = await fetch('/api/voice-config', {
          signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(1500) : undefined,
        });
        if (res.ok) {
          const data = await res.json();
          if (data && typeof data.wsUrl === 'string' && (data.wsUrl.startsWith('wss://') || data.wsUrl.startsWith('ws://'))) {
            resolved = data.wsUrl;
          }
        }
      } catch {
        // Fall back to same-origin /live below (local Vite/Express dev or offline).
      }
    }
    cachedVoiceWsBaseUrl = resolved;
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const baseUrl = cachedVoiceWsBaseUrl || `${protocol}//${window.location.host}/live`;
  if (!lang) {
    return baseUrl;
  }
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}lang=${encodeURIComponent(lang)}`;
}

/**
 * Convert Float32 mono audio samples [-1, 1] to 16-bit signed little-endian PCM.
 */
export function float32ToPcm16(pcmData: Float32Array): Int16Array {
  const out = new Int16Array(pcmData.length);
  for (let i = 0; i < pcmData.length; i++) {
    const s = Math.max(-1, Math.min(1, pcmData[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/**
 * Encode an ArrayBuffer of PCM16 little-endian bytes to base64.
 */
export function pcm16BufferToBase64(buffer: ArrayBuffer): string {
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
  const buffer = new ArrayBuffer(pcmData.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < pcmData.length; i++) {
    const s = Math.max(-1, Math.min(1, pcmData[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return pcm16BufferToBase64(buffer);
}

/**
 * Decode a base64-encoded 16-bit little-endian PCM payload into Float32 samples [-1, 1].
 */
export function base64ToPcmFloat32(base64Audio: string): Float32Array {
  const binary = atob(base64Audio);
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
  const minStart = Math.max(0, currentTime) + Math.max(0, lookaheadSec);
  if (!Number.isFinite(nextPlayTime) || nextPlayTime <= currentTime) {
    return minStart;
  }
  return Math.max(nextPlayTime, currentTime);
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
  const cleanIncoming = incoming.trim();
  if (!cleanIncoming) return previous;
  if (!previous) return cleanIncoming;
  if (cleanIncoming.startsWith(previous)) return cleanIncoming;
  const needsSpace = !/[\s\n]$/.test(previous) && !/^[,.;:!?]/.test(cleanIncoming);
  return needsSpace ? `${previous} ${cleanIncoming}` : `${previous}${cleanIncoming}`;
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
  const base = finishedRef.current ? '' : textRef.current;
  const merged = mergeTranscriptChunk(base, incomingText);
  textRef.current = merged;
  finishedRef.current = finished;
  return merged;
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

  const ensureOutputAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AudioCtxCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return null;
    if (!outputAudioCtxRef.current || outputAudioCtxRef.current.state === 'closed') {
      outputAudioCtxRef.current = new AudioCtxCtor({ sampleRate: OUTPUT_SAMPLE_RATE });
      nextPlayTimeRef.current = 0;
    }
    if (outputAudioCtxRef.current.state === 'suspended') {
      outputAudioCtxRef.current.resume().catch(() => {});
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
        source.stop();
        source.disconnect();
      } catch {
        // Ignore nodes that have already stopped
      }
    }
    nextPlayTimeRef.current = 0;
    setIsSpeaking(false);
  }, []);

  /**
   * Schedule a 24kHz mono 16-bit PCM chunk onto the gapless Web Audio playback queue.
   */
  const playAudioChunk = useCallback(
    (base64Audio: string) => {
      const audioCtx = ensureOutputAudioContext();
      if (!audioCtx || !base64Audio) return;

      const channelData = base64ToPcmFloat32(base64Audio);
      if (channelData.length === 0) return;

      const buffer = audioCtx.createBuffer(1, channelData.length, OUTPUT_SAMPLE_RATE);
      buffer.getChannelData(0).set(channelData);

      const source = audioCtx.createBufferSource();
      source.buffer = buffer;
      source.connect(audioCtx.destination);

      const startAt = computeNextPlayTime(audioCtx.currentTime, nextPlayTimeRef.current);
      nextPlayTimeRef.current = startAt + buffer.duration;

      activeSourcesRef.current.push(source);
      setIsSpeaking(true);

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
          setIsSpeaking(false);
        }
      };

      source.start(startAt);
    },
    [ensureOutputAudioContext]
  );

  const stopRecording = useCallback(() => {
    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.port.onmessage = null;
        workletNodeRef.current.disconnect();
      } catch {}
      workletNodeRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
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
      try {
        inputAudioCtxRef.current.close().catch(() => {});
      } catch {}
      inputAudioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    isRecordingRef.current = false;
    setIsRecording(false);
    setCaptureMode('idle');
  }, []);

  const startRecording = useCallback(async () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (isRecordingRef.current) return;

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
      if (!isMountedRef.current || manualDisconnectRef.current || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const AudioCtxCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      const inputCtx = new AudioCtxCtor({ sampleRate: INPUT_SAMPLE_RATE });
      if (inputCtx.state === 'suspended') {
        await inputCtx.resume();
      }
      inputAudioCtxRef.current = inputCtx;
      ensureOutputAudioContext();

      const source = inputCtx.createMediaStreamSource(stream);
      micSourceRef.current = source;

      const sendPcmBase64 = (base64: string) => {
        if (wsRef.current?.readyState === WebSocket.OPEN && base64) {
          wsRef.current.send(JSON.stringify({ audio: base64 }));
        }
      };

      // Primary path: AudioWorkletNode off-main-thread capture
      let workletAttached = false;
      if (typeof AudioWorkletNode !== 'undefined' && inputCtx.audioWorklet) {
        try {
          await inputCtx.audioWorklet.addModule(workletUrl);
          const workletNode = new AudioWorkletNode(inputCtx, WORKLET_PROCESSOR_NAME, {
            numberOfInputs: 1,
            numberOfOutputs: 0,
            channelCount: 1,
            processorOptions: { bufferSize: 2048 },
          });
          workletNode.port.onmessage = (event: MessageEvent) => {
            if (event.data instanceof ArrayBuffer) {
              sendPcmBase64(pcm16BufferToBase64(event.data));
            }
          };
          source.connect(workletNode);
          workletNodeRef.current = workletNode;
          setCaptureMode('worklet');
          workletAttached = true;
        } catch (workletErr) {
          console.warn('AudioWorklet unavailable, falling back to ScriptProcessorNode:', workletErr);
        }
      }

      // Fallback path: ScriptProcessorNode routed into a muted GainNode to prevent speaker echo
      if (!workletAttached) {
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        const silentGain = inputCtx.createGain();
        silentGain.gain.value = 0;

        processor.onaudioprocess = (e) => {
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            sendPcmBase64(pcmToBase64(e.inputBuffer.getChannelData(0)));
          }
        };

        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(inputCtx.destination);
        processorRef.current = processor;
        silentGainRef.current = silentGain;
        setCaptureMode('script-processor');
      }

      isRecordingRef.current = true;
      setIsRecording(true);
    } catch (e) {
      console.error('Error accessing microphone', e);
      setError('Microphone access denied or unavailable.');
      stopRecording();
    }
  }, [ensureOutputAudioContext, stopRecording, workletUrl]);

  const appendTranscriptHistory = useCallback((role: 'user' | 'assistant', text: string, finished: boolean) => {
    const clean = text.trim();
    if (!clean) return;
    setTranscriptHistory((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role && !last.finished) {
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
      return [...prev.slice(-(MAX_TRANSCRIPT_HISTORY - 1)), nextEntry];
    });
  }, []);

  const connectInternal = useCallback(async () => {
    if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      setError(null);
      manualDisconnectRef.current = false;
      ensureOutputAudioContext();

      const wsUrl = await resolveLiveVoiceWsUrl(lang);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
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
        setError('Live voice connection interrupted.');
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        setIsConnected(false);
        stopAllPlayback();

        if (!resumeRecordingAfterReconnectRef.current) {
          stopRecording();
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);

          if (msg.interrupted) {
            stopAllPlayback();
            outputTurnFinishedRef.current = true;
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
              setGoAwayNotice('Voice session time limit reached. Click Connect to start a fresh session.');
              setIsReconnecting(false);
              return;
            }

            reconnectAttemptsRef.current += 1;
            const delayMs = parseGoAwayDelayMs(timeLeft);
            const wasRecording = isRecordingRef.current;
            resumeRecordingAfterReconnectRef.current = wasRecording;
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
              if (manualDisconnectRef.current) return;
              if (wasRecording) {
                stopRecording();
              }
              stopAllPlayback();
              if (wsRef.current) {
                try {
                  wsRef.current.close(1000, 'Graceful goAway reconnect');
                } catch {}
                wsRef.current = null;
              }
              connectInternal();
            }, delayMs);
          }
        } catch {
          // Ignore malformed server frames safely
        }
      };
    } catch (e) {
      console.error('Failed to connect to live voice WebSocket:', e);
      setError('Unable to establish live voice session.');
      setIsReconnecting(false);
    }
  }, [appendTranscriptHistory, ensureOutputAudioContext, lang, playAudioChunk, startRecording, stopAllPlayback, stopRecording]);

  const connect = useCallback(async () => {
    reconnectAttemptsRef.current = 0;
    await connectInternal();
  }, [connectInternal]);

  const disconnect = useCallback(() => {
    manualDisconnectRef.current = true;
    resumeRecordingAfterReconnectRef.current = false;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close(1000, 'Client disconnect');
      } catch {}
      wsRef.current = null;
    }
    stopAllPlayback();
    stopRecording();
    if (outputAudioCtxRef.current && outputAudioCtxRef.current.state !== 'closed') {
      outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
    setIsConnected(false);
    setIsReconnecting(false);
    setGoAwayNotice(null);
  }, [stopAllPlayback, stopRecording]);

  const sendTextMessage = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ text: clean }));
      inputTurnTextRef.current = clean;
      inputTurnFinishedRef.current = true;
      setInputTranscript(clean);
      setTranscript(clean);
      appendTranscriptHistory('user', clean, true);
    }
  }, [appendTranscriptHistory]);

  const clearTranscripts = useCallback(() => {
    inputTurnTextRef.current = '';
    outputTurnTextRef.current = '';
    inputTurnFinishedRef.current = false;
    outputTurnFinishedRef.current = false;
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
