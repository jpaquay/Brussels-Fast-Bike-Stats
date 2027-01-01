import React, { useEffect, useRef, useState } from 'react';
import {
  Image as ImageIcon,
  Loader2,
  Map as MapIcon,
  Mic,
  MicOff,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useLiveVoice } from '../hooks/useLiveVoice';
import { LANG_LABELS } from '../i18n/translations';
import { useI18n } from '../i18n/useI18n';
import { trackEvent } from '../services/analytics';

export interface GracqChatDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  isDark: boolean;
}

const CHAT_REQUEST_TIMEOUT_MS = 30_000;
const IMAGE_REQUEST_TIMEOUT_MS = 45_000;
const MAX_CLIENT_HISTORY_TURNS = 6;
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;
const RESIDUAL_ENCODED_DANGEROUS_RE = /%2e|%5c|%[01][0-9a-f]|%7f|%c2%[89][0-9a-f]/i;

function containsTraversalOrControl(raw: string): boolean {
  if (CONTROL_CHAR_RE.test(raw)) return true;
  let current = raw;
  for (let i = 0; i < 3; i++) {
    if (current.includes('..') || current.includes('\\') || CONTROL_CHAR_RE.test(current)) {
      return true;
    }
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return true;
    }
    if (next === current) return false;
    current = next;
  }
  return (
    current.includes('..') ||
    current.includes('\\') ||
    CONTROL_CHAR_RE.test(current) ||
    RESIDUAL_ENCODED_DANGEROUS_RE.test(current)
  );
}

export function isSafeMarkdownHref(href?: string): boolean {
  if (typeof href !== 'string') return false;
  const trimmed = href.trim();
  if (CONTROL_CHAR_RE.test(trimmed)) return false;
  if (!/^(https?:\/\/|mailto:)/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'mailto:') {
      return parsed.pathname.trim().length > 0;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (/^https?:\/\/[^/?#]*@/i.test(trimmed)) return false;
    return !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function isSafeMarkdownImageSrc(src?: string): boolean {
  if (typeof src !== 'string') return false;
  const trimmed = src.trim();
  return (
    trimmed.startsWith('/images/') &&
    !trimmed.startsWith('//') &&
    !containsTraversalOrControl(trimmed)
  );
}

export function isSafeGeneratedImageUrl(src?: unknown): src is string {
  if (typeof src !== 'string') return false;
  const trimmed = src.trim();
  return isSafeMarkdownImageSrc(trimmed) || SAFE_DATA_IMAGE_RE.test(trimmed);
}

export async function safeParseJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await res.text();
    if (!text.trim()) return null;
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function buildChatPayloadMessages(
  messages: ReadonlyArray<{ role: 'user' | 'model'; text: string; type?: 'text' | 'image' | 'map'; isError?: boolean }>,
  nextUserText: string
): Array<{ role: 'user' | 'model'; text: string }> {
  const safeMessages = Array.isArray(messages) ? messages : [];
  const textHistory = safeMessages
    .filter(
      (m) =>
        typeof m === 'object' &&
        m !== null &&
        (m.role === 'user' || m.role === 'model') &&
        m.type !== 'image' &&
        !m.isError &&
        typeof m.text === 'string' &&
        m.text.trim().length > 0
    )
    .map((m) => ({ role: m.role, text: m.text }));
  const next = typeof nextUserText === 'string' && nextUserText.trim().length > 0
    ? [{ role: 'user' as const, text: nextUserText }]
    : [];
  return [...textHistory, ...next].slice(-MAX_CLIENT_HISTORY_TURNS);
}

export function formatSafeMapUrlsSection(urls: unknown, heading: string): string {
  if (!Array.isArray(urls)) return '';
  const safeUrls = Array.from(
    new Set(
      urls
        .filter((u): u is string => typeof u === 'string' && isSafeMarkdownHref(u))
        .map((u) => u.trim())
    )
  );
  if (safeUrls.length === 0) return '';
  const list = safeUrls.map((u) => `- ${u}`).join('\n');
  const cleanHeading =
    typeof heading === 'string'
      ? heading.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\*/g, '').trim()
      : '';
  return cleanHeading ? `\n\n**${cleanHeading}**\n${list}` : `\n\n${list}`;
}

function sanitizeMarkdownUrl(url: string): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (isSafeMarkdownHref(trimmed) || isSafeMarkdownImageSrc(trimmed)) {
    return trimmed;
  }
  return '';
}

const MARKDOWN_COMPONENTS = {
  a: ({ href, children }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => {
    if (!isSafeMarkdownHref(href)) {
      return <span className="underline decoration-dotted">{children}</span>;
    }
    return (
      <a
        href={href!.trim()}
        target="_blank"
        rel="noopener noreferrer"
        className="text-blue-700 dark:text-blue-400 hover:underline break-all"
      >
        {children}
      </a>
    );
  },
  img: ({ src, alt }: React.ImgHTMLAttributes<HTMLImageElement>) => {
    if (!isSafeMarkdownImageSrc(src)) {
      return (
        <span className="text-xs italic opacity-80">
          {alt ? `[${alt}]` : '[image omitted]'}
        </span>
      );
    }
    return (
      <img
        src={src!.trim()}
        alt={alt || ''}
        loading="lazy"
        decoding="async"
        className="rounded-lg max-w-full"
      />
    );
  },
};

export const GracqChatDrawer: React.FC<GracqChatDrawerProps> = ({
  isOpen,
  onClose,
  isDark,
}) => {
  const { lang, t } = useI18n();
  const [chatMessages, setChatMessages] = useState<
    { role: 'user' | 'model'; text: string; type?: 'text' | 'image' | 'map'; isError?: boolean }[]
  >([]);
  const [chatInput, setChatInput] = useState('');
  const [chatMode, setChatMode] = useState<'chat' | 'image' | 'map'>('chat');
  const [isLoading, setIsLoading] = useState(false);

  const drawerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const activeRequestRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const isSubmittingRef = useRef(false);
  const prevIsOpenRef = useRef(isOpen);
  const isMountedRef = useRef(true);
  const chatModeRef = useRef(chatMode);
  chatModeRef.current = chatMode;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      isSubmittingRef.current = false;
      requestIdRef.current += 1;
      activeRequestRef.current?.abort();
      activeRequestRef.current = null;
    };
  }, []);

  useFocusTrap({
    isOpen,
    containerRef: drawerRef,
    onClose,
    initialFocusRef: inputRef,
  });

  const {
    isConnected,
    isRecording,
    isSpeaking,
    isReconnecting,
    captureMode,
    inputTranscript,
    outputTranscript,
    goAwayNotice,
    error: voiceError,
    connect,
    disconnect,
    startRecording,
    stopRecording,
    stopAllPlayback,
  } = useLiveVoice({ lang });

  useEffect(() => {
    const wasOpen = prevIsOpenRef.current;
    prevIsOpenRef.current = isOpen;
    if (wasOpen && !isOpen) {
      isSubmittingRef.current = false;
      requestIdRef.current += 1;
      activeRequestRef.current?.abort();
      activeRequestRef.current = null;
      setIsLoading(false);
      disconnect();
    }
  }, [disconnect, isOpen]);

  useEffect(() => {
    if (isOpen) {
      let prefersReducedMotion = false;
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        try {
          prefersReducedMotion = Boolean(
            window.matchMedia('(prefers-reduced-motion: reduce)')?.matches,
          );
        } catch {
          prefersReducedMotion = false;
        }
      }
      chatEndRef.current?.scrollIntoView?.({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
    }
  }, [chatMessages, isOpen]);

  const fetchWithTimeout = async (
    url: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<{ res: Response | null; data: Record<string, unknown> | null; aborted: boolean }> => {
    activeRequestRef.current?.abort();
    const controller = new AbortController();
    activeRequestRef.current = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      const data = await safeParseJson(res);
      if (controller.signal.aborted) {
        if (timedOut) {
          throw new Error('Request timed out');
        }
        return { res: null, data: null, aborted: true };
      }
      return { res, data, aborted: false };
    } catch (err) {
      if (controller.signal.aborted && !timedOut) {
        return { res: null, data: null, aborted: true };
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (activeRequestRef.current === controller) {
        activeRequestRef.current = null;
      }
    }
  };

  const getSafeApiMessage = (data: Record<string, unknown> | null, fallback: string): string => {
    if (!data) return fallback;
    if (typeof data.text === 'string' && data.text.trim()) return data.text;
    if (typeof data.message === 'string' && data.message.trim()) return data.message;
    if (typeof data.error === 'string' && data.error.trim()) return data.error;
    return fallback;
  };

  const handleSendMessage = async (
    e?: React.FormEvent,
    forceInput?: string,
    type: 'text' | 'high-think' | 'low-latency' = 'text',
  ) => {
    if (e) e.preventDefault();
    const text = (forceInput ?? chatInput).trim();
    if (!text || isLoading || isSubmittingRef.current) return;

    isSubmittingRef.current = true;
    trackEvent('ai_ask', {
      chat_mode: chatMode,
      prompt_type: type,
      ui_lang: lang,
    });

    setChatInput('');
    setIsLoading(true);
    const currentRequestId = ++requestIdRef.current;

    if (chatMode === 'image' && !forceInput) {
      chatModeRef.current = 'chat';
      setChatMode('chat');
      setChatMessages((prev) => [
        ...prev,
        { role: 'user', text: t('gracqImagePromptPrefix', { prompt: text }) },
      ]);
      try {
        const { res, data, aborted } = await fetchWithTimeout(
          '/api/image',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt: text, aspectRatio: '16:9', lang }),
          },
          IMAGE_REQUEST_TIMEOUT_MS,
        );
        if (aborted || !res || !isMountedRef.current || currentRequestId !== requestIdRef.current) return;
        if (res.ok && isSafeGeneratedImageUrl(data?.imageUrl)) {
          setChatMessages((prev) => [...prev, { role: 'model', text: data.imageUrl as string, type: 'image' }]);
        } else if (data?.throttled || (typeof data?.text === 'string' && data.text.trim())) {
          setChatMessages((prev) => [
            ...prev,
            { role: 'model', text: getSafeApiMessage(data, t('gracqImageFailed')), isError: !res.ok },
          ]);
        } else {
          setChatMessages((prev) => [
            ...prev,
            { role: 'model', text: getSafeApiMessage(data, t('gracqImageFailed')), isError: true },
          ]);
        }
      } catch {
        if (!isMountedRef.current || currentRequestId !== requestIdRef.current) return;
        setChatMessages((prev) => [...prev, { role: 'model', text: t('gracqError'), isError: true }]);
      } finally {
        if (currentRequestId === requestIdRef.current) {
          isSubmittingRef.current = false;
          if (isMountedRef.current) setIsLoading(false);
        }
      }
      return;
    }

    if (chatMode === 'map' && !forceInput) {
      chatModeRef.current = 'chat';
      setChatMode('chat');
      setChatMessages((prev) => [
        ...prev,
        { role: 'user', text: t('gracqMapQueryPrefix', { prompt: text }) },
      ]);
      try {
        const { res, data, aborted } = await fetchWithTimeout(
          '/api/maps-chat',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt: text, lang }),
          },
          CHAT_REQUEST_TIMEOUT_MS,
        );
        if (aborted || !res || !isMountedRef.current || currentRequestId !== requestIdRef.current) return;
        const urlsText = res.ok ? formatSafeMapUrlsSection(data?.urls, t('gracqMapSourcesHeading')) : '';
        const bodyText = getSafeApiMessage(data, urlsText ? '' : t('gracqError'));
        const combined = bodyText + urlsText;
        setChatMessages((prev) => [
          ...prev,
          {
            role: 'model',
            text: combined || t('gracqError'),
            type: 'map',
            isError: !res.ok || !combined,
          },
        ]);
      } catch {
        if (!isMountedRef.current || currentRequestId !== requestIdRef.current) return;
        setChatMessages((prev) => [...prev, { role: 'model', text: t('gracqError'), isError: true }]);
      } finally {
        if (currentRequestId === requestIdRef.current) {
          isSubmittingRef.current = false;
          if (isMountedRef.current) setIsLoading(false);
        }
      }
      return;
    }

    setChatMessages((prev) => [...prev, { role: 'user', text }]);

    try {
      let endpoint = '/api/chat';
      let body: Record<string, unknown> = {
        messages: buildChatPayloadMessages(chatMessages, text),
        lang,
      };

      if (type === 'high-think') {
        body.thinking = true;
      } else if (type === 'low-latency') {
        endpoint = '/api/stats-analysis';
        body = { dataContext: text, lang };
      }

      const { res, data, aborted } = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        CHAT_REQUEST_TIMEOUT_MS,
      );
      if (aborted || !res || !isMountedRef.current || currentRequestId !== requestIdRef.current) return;

      setChatMessages((prev) => [
        ...prev,
        {
          role: 'model',
          text: getSafeApiMessage(data, t('gracqError')),
          isError: !res.ok && !data?.throttled,
        },
      ]);
    } catch {
      if (!isMountedRef.current || currentRequestId !== requestIdRef.current) return;
      setChatMessages((prev) => [...prev, { role: 'model', text: t('gracqError'), isError: true }]);
    } finally {
      if (currentRequestId === requestIdRef.current) {
        isSubmittingRef.current = false;
        if (isMountedRef.current) setIsLoading(false);
      }
    }
  };

  const handleGenerateImage = () => {
    const next = chatModeRef.current === 'image' ? 'chat' : 'image';
    chatModeRef.current = next;
    setChatMode(next);
    if (next === 'image') setChatInput(t('gracqSampleImagePrompt'));
  };

  const handleMapsGrounding = () => {
    const next = chatModeRef.current === 'map' ? 'chat' : 'map';
    chatModeRef.current = next;
    setChatMode(next);
    if (next === 'map') setChatInput(t('gracqSampleMapPrompt'));
  };

  if (!isOpen) return null;

  return (
    <>
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px] z-40 transition-opacity duration-200"
        aria-hidden="true"
      />
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="gracq-drawer-title"
        tabIndex={-1}
        className="fixed top-0 right-0 h-full w-full sm:w-[420px] z-50 shadow-2xl transition-transform duration-200"
      >
        <div
          className={`w-full h-full flex flex-col border-l backdrop-blur-xl overflow-hidden ${
            isDark
              ? 'bg-[#0f172a]/95 border-white/10 text-white'
              : 'bg-white/95 border-slate-200 text-slate-900'
          }`}
        >
          {/* Drawer Header */}
          <div
            className={`p-4 border-b flex items-center justify-between ${
              isDark ? 'border-white/10 bg-black/40' : 'border-slate-200 bg-slate-100/80'
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="relative">
                <div className="w-10 h-10 bg-blue-700 rounded-xl flex items-center justify-center shadow-inner">
                  <Sparkles className="w-5 h-5 text-white" aria-hidden="true" />
                </div>
                <div
                  className="absolute -bottom-1 -right-1 w-3 h-3 bg-emerald-500 border-2 border-white rounded-full"
                  aria-hidden="true"
                />
              </div>
              <div>
                <h2 id="gracq-drawer-title" className="font-bold text-sm">
                  {t('gracqAssistant')}
                </h2>
                <p className="text-[11px] text-blue-700 dark:text-blue-400 font-semibold">
                  {t('gracqSubtitle')} • {LANG_LABELS[lang].short}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleMapsGrounding}
                title={t('mapsGrounding')}
                aria-label={t('mapsGrounding')}
                aria-pressed={chatMode === 'map'}
                className={`p-2 min-w-[32px] min-h-[32px] rounded-lg transition-colors cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  chatMode === 'map'
                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/40'
                    : isDark
                      ? 'bg-white/5 hover:bg-white/10 text-slate-300'
                      : 'bg-white hover:bg-slate-100 text-slate-700 shadow-sm'
                }`}
              >
                <MapIcon size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleGenerateImage}
                title={t('generateImage')}
                aria-label={t('generateImage')}
                aria-pressed={chatMode === 'image'}
                className={`p-2 min-w-[32px] min-h-[32px] rounded-lg transition-colors cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  chatMode === 'image'
                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/40'
                    : isDark
                      ? 'bg-white/5 hover:bg-white/10 text-slate-300'
                      : 'bg-white hover:bg-slate-100 text-slate-700 shadow-sm'
                }`}
              >
                <ImageIcon size={16} aria-hidden="true" />
              </button>

              {/* Close / Fold Drawer Button */}
              <button
                type="button"
                onClick={onClose}
                aria-keyshortcuts="Escape"
                className={`p-2 min-w-[32px] min-h-[32px] rounded-lg transition-colors cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  isDark
                    ? 'bg-white/10 hover:bg-white/20 text-white'
                    : 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                }`}
                title={t('closePanel')}
                aria-label={t('closePanel')}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Live Voice 2.0 Status Bar */}
          {(isConnected || isReconnecting || voiceError || goAwayNotice) && (
            <div
              role={voiceError ? 'alert' : 'status'}
              aria-live={voiceError ? 'assertive' : 'polite'}
              aria-atomic="true"
              className={`px-4 py-2 border-b text-[11px] flex flex-col gap-1 ${
                voiceError
                  ? isDark
                    ? 'border-red-500/30 bg-red-950/50 text-red-200'
                    : 'border-red-200 bg-red-50 text-red-900'
                  : isDark
                    ? 'border-white/10 bg-blue-950/40 text-blue-200'
                    : 'border-blue-100 bg-blue-50 text-blue-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      voiceError
                        ? 'bg-red-500'
                        : isReconnecting
                          ? 'bg-amber-400 animate-pulse'
                          : isSpeaking
                            ? 'bg-emerald-400 animate-ping'
                            : 'bg-emerald-500'
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    {voiceError
                      ? voiceError
                      : isReconnecting
                        ? goAwayNotice || t('voiceReconnecting')
                        : isSpeaking
                          ? t('voiceSpeaking')
                          : isRecording
                            ? captureMode === 'worklet'
                              ? t('voiceListeningWorklet')
                              : t('voiceListeningPcm')
                            : t('voiceConnected')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {isSpeaking && (
                    <button
                      type="button"
                      aria-label={t('voiceMuteBtn')}
                      onClick={() => {
                        trackEvent('voice_session', {
                          action: 'mute',
                          capture_mode: captureMode,
                          ui_lang: lang,
                        });
                        stopAllPlayback();
                      }}
                      className="px-2 py-1 min-h-[24px] rounded bg-amber-500/20 hover:bg-amber-500/30 font-bold text-[10px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      {t('voiceMuteBtn')}
                    </button>
                  )}
                  {isConnected && (
                    <button
                      type="button"
                      aria-label={t('voiceDisconnectBtn')}
                      onClick={() => {
                        trackEvent('voice_session', {
                          action: 'disconnect',
                          capture_mode: captureMode,
                          ui_lang: lang,
                        });
                        disconnect();
                      }}
                      className="px-2 py-1 min-h-[24px] rounded bg-slate-500/20 hover:bg-slate-500/30 font-bold text-[10px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      {t('voiceDisconnectBtn')}
                    </button>
                  )}
                </div>
              </div>
              {(inputTranscript || outputTranscript) && (
                <p
                  className="text-[10px] opacity-85 truncate"
                  title={outputTranscript || inputTranscript}
                >
                  {outputTranscript || inputTranscript}
                </p>
              )}
            </div>
          )}

          {/* Polite mode announcement for assistive technology */}
          <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {chatMode === 'map'
              ? t('mapsGrounding')
              : chatMode === 'image'
                ? t('generateImage')
                : ''}
          </div>

          {/* Chat Messages */}
          <div
            role="log"
            aria-live="polite"
            aria-relevant="additions text"
            aria-busy={isLoading}
            aria-label={t('gracqAssistant')}
            className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar"
          >
            <div
              className={`p-3 rounded-2xl text-sm leading-relaxed rounded-tl-sm w-[90%] ${
                isDark ? 'bg-black/40 text-slate-200' : 'bg-slate-100 text-slate-800'
              }`}
            >
              {t('gracqWelcome')}
            </div>

            {chatMessages.map((msg, i) => (
              <div
                key={i}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  role={msg.isError ? 'alert' : undefined}
                  className={`p-3 rounded-2xl text-sm leading-relaxed max-w-[90%] ${
                    msg.role === 'user'
                      ? 'bg-blue-700 text-white rounded-tr-sm'
                      : msg.isError
                        ? isDark
                          ? 'bg-red-950/50 border border-red-500/30 text-red-200 rounded-tl-sm'
                          : 'bg-red-50 border border-red-200 text-red-800 rounded-tl-sm'
                        : isDark
                          ? 'bg-black/40 text-slate-200 rounded-tl-sm'
                          : 'bg-slate-100 text-slate-800 rounded-tl-sm'
                  }`}
                >
                  {msg.type === 'image' && isSafeGeneratedImageUrl(msg.text) ? (
                    <img
                      src={msg.text.trim()}
                      alt={t('gracqGeneratedImageAlt')}
                      className="rounded-lg max-w-full"
                    />
                  ) : (
                    <div className="markdown-body text-sm">
                      <ReactMarkdown
                        urlTransform={sanitizeMarkdownUrl}
                        components={MARKDOWN_COMPONENTS}
                      >
                        {typeof msg.text === 'string' ? msg.text : ''}
                      </ReactMarkdown>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {isLoading && (
              <div className="flex justify-start">
                <div
                  role="status"
                  aria-live="polite"
                  className={`p-3 rounded-2xl text-sm rounded-tl-sm flex items-center gap-2 ${
                    isDark ? 'bg-black/40 text-slate-300' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" /> {t('gracqThinking')}
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Chat Input */}
          <div
            className={`p-4 border-t ${
              isDark ? 'border-white/10 bg-black/40' : 'border-slate-200 bg-slate-50'
            }`}
          >
            <form onSubmit={handleSendMessage} className="flex items-center gap-2 relative">
              <input
                ref={inputRef}
                type="text"
                autoComplete="off"
                enterKeyHint="send"
                aria-label={
                  chatMode === 'image'
                    ? t('gracqPlaceholderImage')
                    : chatMode === 'map'
                      ? t('gracqPlaceholderMap')
                      : t('gracqPlaceholderChat')
                }
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.nativeEvent?.isComposing || e.nativeEvent?.keyCode === 229)) {
                    e.preventDefault();
                  }
                }}
                placeholder={
                  chatMode === 'image'
                    ? t('gracqPlaceholderImage')
                    : chatMode === 'map'
                      ? t('gracqPlaceholderMap')
                      : t('gracqPlaceholderChat')
                }
                className={`flex-1 pl-4 pr-11 py-2.5 rounded-xl text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-all ${
                  isDark
                    ? 'bg-white/5 focus:bg-white/10 text-white placeholder:text-slate-400'
                    : 'bg-white border border-slate-300 focus:border-blue-600 text-slate-900 placeholder:text-slate-500 shadow-sm'
                }`}
              />

              {isConnected ? (
                <button
                  type="button"
                  aria-pressed={isRecording}
                  onClick={() => {
                    trackEvent('voice_session', {
                      action: isRecording ? 'stop_recording' : 'start_recording',
                      capture_mode: captureMode,
                      ui_lang: lang,
                    });
                    if (isRecording) {
                      stopRecording();
                    } else {
                      Promise.resolve(startRecording()).catch(() => {});
                    }
                  }}
                  className={`absolute right-12 p-1.5 min-w-[28px] min-h-[28px] rounded-lg transition-colors cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    isRecording
                      ? 'text-red-500 animate-pulse bg-red-500/10'
                      : isDark
                        ? 'text-slate-300 hover:text-white hover:bg-white/10'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                  title={isRecording ? t('stopRecording') : t('speakToGracq')}
                  aria-label={isRecording ? t('stopRecording') : t('speakToGracq')}
                >
                  {isRecording ? (
                    <MicOff size={16} aria-hidden="true" />
                  ) : (
                    <Mic size={16} aria-hidden="true" />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    trackEvent('voice_session', {
                      action: 'connect',
                      capture_mode: captureMode,
                      ui_lang: lang,
                    });
                    Promise.resolve(connect()).catch(() => {});
                  }}
                  className={`absolute right-12 p-1.5 min-w-[28px] min-h-[28px] rounded-lg transition-colors cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    isDark
                      ? 'text-blue-400 hover:text-blue-300 hover:bg-white/10'
                      : 'text-blue-700 hover:text-blue-800 hover:bg-blue-50'
                  }`}
                  title={t('connectVoice')}
                  aria-label={t('connectVoice')}
                >
                  <Mic size={16} aria-hidden="true" />
                </button>
              )}

              <button
                type="submit"
                disabled={!chatInput.trim() || isLoading}
                aria-label={t('gracqSendAria')}
                className="w-10 h-10 rounded-xl bg-blue-700 text-white flex items-center justify-center hover:bg-blue-600 disabled:opacity-50 disabled:hover:bg-blue-700 transition-colors shrink-0 shadow-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1"
              >
                <Send size={16} aria-hidden="true" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </>
  );
};
