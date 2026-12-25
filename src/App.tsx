import React, { Suspense, lazy, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useLiveVoice } from './hooks/useLiveVoice';
import {
  Mic,
  MicOff,
  Send,
  Image as ImageIcon,
  Map as MapIcon,
  Loader2,
  Sparkles,
  Sun,
  Moon,
  MapPin,
  Info,
  ExternalLink,
  X,
  Award,
  Gauge,
  BookOpen,
  Share2,
  AlertTriangle,
  RefreshCw,
  ArrowLeftRight,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { RideabilityCard } from './components/RideabilityCard';
import { EcoImpactTicker } from './components/EcoImpactTicker';
import { COUNTER_PHOTOS } from './data/counterPhotos';
import { getStationById, SHORT_STATION_LABELS, STATIONS, VALID_COUNTERS } from './data/stations';
import { computeCorridorIntelligence } from './services/corridorIntelligence';
import type { BrusselsWeatherReport } from './services/weatherEngine';
import { useI18n } from './i18n/useI18n';
import { LANG_LABELS, SUPPORTED_LANGS, type SupportedLang } from './i18n/translations';
import { setAnalyticsContext, trackEvent } from './services/analytics';

const MapTab = lazy(() => import('./components/MapTab').then((m) => ({ default: m.MapTab })));
const AnalyticsTab = lazy(() =>
  import('./components/AnalyticsTab').then((m) => ({ default: m.AnalyticsTab })),
);
const HelpTab = lazy(() => import('./components/HelpTab').then((m) => ({ default: m.HelpTab })));
const DocsTab = lazy(() => import('./components/DocsTab').then((m) => ({ default: m.DocsTab })));
const CounterDetails = lazy(() =>
  import('./components/CounterDetails').then((m) => ({ default: m.CounterDetails })),
);
const ShareSnapshotModal = lazy(() =>
  import('./components/ShareSnapshotModal').then((m) => ({ default: m.ShareSnapshotModal })),
);

function isSafeMarkdownHref(href?: string): boolean {
  if (!href) return false;
  const trimmed = href.trim();
  if (!/^(https?:|mailto:)/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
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
        className="text-blue-500 hover:underline break-all"
      >
        {children}
      </a>
    );
  },
};

const FB_SWR_TTL_MS = 6 * 60 * 60 * 1000;
const FB_SWR_WEATHER_KEY = 'fb_swr_weather_v1';
const FB_SWR_BIKES_KEY = 'fb_swr_bikes_v1';

function readSwrCache<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; payload?: T };
    if (
      parsed &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt <= FB_SWR_TTL_MS &&
      parsed.payload !== undefined
    ) {
      return parsed.payload;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeSwrCache<T>(key: string, payload: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), payload }));
  } catch {
    // ignore quota errors
  }
}

function TabSkeleton({ isDark }: { isDark: boolean }) {
  const blockClass = isDark ? 'bg-white/10' : 'bg-slate-200';
  return (
    <div
      role="status"
      aria-label="Loading"
      className={`rounded-3xl border p-6 space-y-4 animate-pulse ${
        isDark ? 'bg-white/[0.03] border-white/10' : 'bg-white border-slate-200 shadow-sm'
      }`}
    >
      <div className={`h-6 w-48 rounded-xl ${blockClass}`} />
      <div className={`h-4 w-72 rounded-lg ${blockClass}`} />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
        <div className={`h-32 rounded-2xl ${blockClass}`} />
        <div className={`h-32 rounded-2xl ${blockClass}`} />
        <div className={`h-32 rounded-2xl ${blockClass}`} />
      </div>
      <div className={`h-64 rounded-2xl ${blockClass}`} />
    </div>
  );
}

type ActiveTab = 'dashboard' | 'analytics' | 'hotspots' | 'help' | 'docs';

const TAB_TO_PATH: Record<ActiveTab, string> = {
  dashboard: '/dashboard',
  hotspots: '/map',
  analytics: '/stats',
  help: '/help',
  docs: '/docs',
};

const VALID_STATION_IDS = VALID_COUNTERS;

function parseTabFromUrl(pathname: string, search: string): ActiveTab {
  const params = new URLSearchParams(search);
  const tabParam = params.get('tab')?.trim().toLowerCase();
  if (tabParam === 'map' || tabParam === 'hotspots') return 'hotspots';
  if (tabParam === 'stats' || tabParam === 'analytics') return 'analytics';
  if (tabParam === 'help') return 'help';
  if (tabParam === 'docs' || tabParam === 'api-docs') return 'docs';
  if (tabParam === 'dashboard') return 'dashboard';

  if (pathname.startsWith('/map') || pathname.startsWith('/hotspots')) return 'hotspots';
  if (pathname.startsWith('/stats') || pathname.startsWith('/analytics')) return 'analytics';
  if (pathname.startsWith('/help')) return 'help';
  if (pathname.startsWith('/docs') || pathname.startsWith('/api-docs')) return 'docs';
  return 'dashboard';
}

function sanitizeStationParam(raw: string | null): string {
  if (!raw) return '';
  const upper = raw.trim().toUpperCase();
  return VALID_STATION_IDS.has(upper) ? upper : '';
}

function syncDeepLinkUrl(params: {
  tab: ActiveTab;
  station: string;
  compare: string;
  lang: SupportedLang;
  push?: boolean;
}): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    url.pathname = TAB_TO_PATH[params.tab];
    url.searchParams.set('tab', params.tab);
    url.searchParams.set('lang', params.lang);
    if (params.station) {
      url.searchParams.set('station', params.station);
    } else {
      url.searchParams.delete('station');
    }
    if (params.compare) {
      url.searchParams.set('compare', params.compare);
    } else {
      url.searchParams.delete('compare');
    }
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    if (params.push) {
      window.history.pushState({}, '', nextUrl);
    } else {
      window.history.replaceState({}, '', nextUrl);
    }
  } catch {
    // Ignore history API errors in restricted environments
  }
}

export default function App() {
  const { lang, setLang, t, formatNumber, getMonthShort, localizeCommune, localizeCorridor } =
    useI18n();

  // Start in LIGHT MODE by default per user request
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [activeTab, setActiveTab] = useState<ActiveTab>(() =>
    typeof window !== 'undefined'
      ? parseTabFromUrl(window.location.pathname, window.location.search)
      : 'dashboard',
  );
  const [chatMessages, setChatMessages] = useState<
    { role: 'user' | 'model'; text: string; type?: 'text' | 'image' | 'map' }[]
  >([]);
  const [chatInput, setChatInput] = useState('');
  const [chatMode, setChatMode] = useState<'chat' | 'image' | 'map'>('chat');
  const initialCachedBikes = useMemo(
    () => readSwrCache<{ data: any; observedAt: string | null }>(FB_SWR_BIKES_KEY),
    [],
  );
  const initialCachedWeather = useMemo(
    () => readSwrCache<BrusselsWeatherReport>(FB_SWR_WEATHER_KEY),
    [],
  );

  const [isLoading, setIsLoading] = useState(false);
  const [bikeData, setBikeData] = useState<any>(() => initialCachedBikes?.data ?? null);
  const [isBikeLoading, setIsBikeLoading] = useState<boolean>(() => !initialCachedBikes?.data);
  const [bikeDataSource, setBikeDataSource] = useState<string>(() =>
    initialCachedBikes?.data ? 'cache' : 'live',
  );
  const [bikeObservedAt, setBikeObservedAt] = useState<string | null>(
    () => initialCachedBikes?.observedAt ?? null,
  );
  const [devicesList, setDevicesList] = useState<any[]>([]);

  // Real Brussels Live Weather State
  const [realWeather, setRealWeather] = useState<BrusselsWeatherReport | null>(
    () => initialCachedWeather,
  );
  const [isWeatherLoading, setIsWeatherLoading] = useState<boolean>(() => !initialCachedWeather);

  // Offline / stale telemetry tracking
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  // Real-time streaming toggle state (OFF BY DEFAULT per user request)
  const [isStreaming, setIsStreaming] = useState<boolean>(false);

  // Gracq AI Agent Slide-Over Drawer state (Folded out on right overlay)
  const [isChatOpen, setIsChatOpen] = useState<boolean>(false);

  // Deep-linkable selected counter & comparison station state
  const [selectedCounterId, setSelectedCounterId] = useState<string>(() =>
    typeof window !== 'undefined'
      ? sanitizeStationParam(new URLSearchParams(window.location.search).get('station'))
      : '',
  );
  const [compareCounterId, setCompareCounterId] = useState<string>(() =>
    typeof window !== 'undefined'
      ? sanitizeStationParam(new URLSearchParams(window.location.search).get('compare'))
      : '',
  );
  const [selectedCounterMeta, setSelectedCounterMeta] = useState<any>(null);
  const [showDetailsModal, setShowDetailsModal] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? Boolean(sanitizeStationParam(new URLSearchParams(window.location.search).get('station')))
      : false,
  );
  const [showInfoModal, setShowInfoModal] = useState<boolean>(false);
  const [showShareModal, setShowShareModal] = useState<boolean>(false);
  const [hasOpenedShareModal, setHasOpenedShareModal] = useState<boolean>(false);

  const chatEndRef = useRef<HTMLDivElement>(null);
  const privacyDialogRef = useRef<HTMLDialogElement>(null);

  const openPrivacyDialog = useCallback(() => {
    const dlg = privacyDialogRef.current;
    if (!dlg) return;
    if (!dlg.open) {
      if (typeof dlg.showModal === 'function') {
        dlg.showModal();
      } else {
        dlg.setAttribute('open', '');
      }
    }
  }, []);

  const closePrivacyDialog = useCallback(() => {
    const dlg = privacyDialogRef.current;
    if (!dlg) return;
    if (typeof dlg.close === 'function') {
      dlg.close();
    } else {
      dlg.removeAttribute('open');
    }
  }, []);

  const openShareModal = useCallback(() => {
    setHasOpenedShareModal(true);
    setShowShareModal(true);
  }, []);

  // Sync theme class
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  // Keep GA4 context synchronized with current language, theme, and active tab
  useEffect(() => {
    setAnalyticsContext({ ui_lang: lang, ui_theme: theme, tab_name: activeTab });
  }, [lang, theme, activeTab]);

  // Listen to browser online/offline status
  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Sync URL on browser back/forward (popstate)
  useEffect(() => {
    const handlePopState = () => {
      const nextTab = parseTabFromUrl(window.location.pathname, window.location.search);
      const params = new URLSearchParams(window.location.search);
      const nextStation = sanitizeStationParam(params.get('station'));
      const nextCompare = sanitizeStationParam(params.get('compare'));
      setActiveTab(nextTab);
      setSelectedCounterId(nextStation);
      setCompareCounterId(nextCompare);
      setShowDetailsModal(Boolean(nextStation));
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Global Escape handler for modals & drawer (respects nested modal defaultPrevented)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (showShareModal) {
        setShowShareModal(false);
      } else if (showInfoModal) {
        setShowInfoModal(false);
      } else if (showDetailsModal) {
        setShowDetailsModal(false);
      } else if (isChatOpen) {
        setIsChatOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showShareModal, showInfoModal, showDetailsModal, isChatOpen]);

  const handleTabChange = (tab: ActiveTab, _path: string, e?: React.MouseEvent) => {
    if (e) e.preventDefault();
    if (tab !== activeTab) {
      trackEvent('tab_switch', {
        tab_name: tab,
        previous_tab: activeTab,
        ui_lang: lang,
        ui_theme: theme,
      });
    }
    setActiveTab(tab);
    syncDeepLinkUrl({
      tab,
      station: selectedCounterId,
      compare: compareCounterId,
      lang,
      push: true,
    });
  };

  // Fetch Live Weather for Brussels
  const fetchLiveBrusselsWeather = useCallback(async () => {
    setIsWeatherLoading(true);
    try {
      const res = await fetch('/api/weather');
      const data: BrusselsWeatherReport = await res.json();
      setRealWeather(data);
      if (data && typeof data.temperature === 'number') {
        writeSwrCache(FB_SWR_WEATHER_KEY, data);
      }
    } catch (err) {
      console.error('Failed to fetch Brussels weather', err);
    } finally {
      setIsWeatherLoading(false);
    }
  }, []);

  const handleWeatherRefresh = useCallback(() => {
    trackEvent('weather_refresh', {
      weather_source: realWeather?.source || 'live',
      rideability_tier: realWeather?.rideabilityTier,
      tab_name: activeTab,
    });
    fetchLiveBrusselsWeather();
  }, [fetchLiveBrusselsWeather, realWeather, activeTab]);

  // Fetch Live Bike Data & Devices
  const fetchBikeData = useCallback(async () => {
    try {
      const res = await fetch('/api/bike-data');
      const srcHeader = res.headers.get('X-Data-Source');
      if (srcHeader) {
        setBikeDataSource(srcHeader);
      } else if (!res.ok) {
        setBikeDataSource('fallback');
      }
      const data = await res.json();
      if (data?.data && typeof data.data === 'object') {
        setBikeData(data.data);
        const requestDate = typeof data.requestDate === 'string' && data.requestDate ? data.requestDate : null;
        let latestCntTime: string | null = null;
        for (const entry of Object.values(data.data) as Array<{ cnt_time?: string }>) {
          if (entry?.cnt_time && (!latestCntTime || entry.cnt_time > latestCntTime)) {
            latestCntTime = entry.cnt_time;
          }
        }
        const observed = requestDate || latestCntTime;
        setBikeObservedAt(observed);
        writeSwrCache(FB_SWR_BIKES_KEY, { data: data.data, observedAt: observed });
      }
    } catch (err) {
      console.error('Failed to fetch bike data', err);
      setBikeDataSource('fallback');
    } finally {
      setIsBikeLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLiveBrusselsWeather();
  }, [fetchLiveBrusselsWeather]);

  useEffect(() => {
    const fetchDevices = async () => {
      try {
        const res = await fetch('/api/bike-devices');
        const data = await res.json();
        if (data?.features) {
          setDevicesList(data.features);
        }
      } catch (err) {
        console.error('Failed to fetch bike devices', err);
      }
    };

    fetchBikeData();
    fetchDevices();

    let interval: ReturnType<typeof setInterval> | null = null;
    if (isStreaming) {
      interval = setInterval(fetchBikeData, 10000);
    }

    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isStreaming, fetchBikeData]);

  // Resolve metadata if a deep-linked station was loaded before devicesList arrived
  useEffect(() => {
    if (selectedCounterId && devicesList.length > 0 && !selectedCounterMeta) {
      const found = devicesList.find(
        (d: any) => d.properties?.device_name === selectedCounterId || d.id === selectedCounterId,
      );
      if (found) setSelectedCounterMeta(found);
    }
  }, [selectedCounterId, devicesList, selectedCounterMeta]);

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

  // Scroll to bottom of chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  const toggleTheme = (newTheme: 'dark' | 'light') => {
    if (newTheme !== theme) {
      trackEvent('theme_change', { ui_theme: newTheme, tab_name: activeTab });
    }
    setTheme(newTheme);
  };

  const handleLanguageChange = (nextLang: SupportedLang) => {
    if (nextLang !== lang) {
      trackEvent('language_change', {
        ui_lang: nextLang,
        previous_lang: lang,
        tab_name: activeTab,
      });
    }
    setLang(nextLang);
  };

  const handleToggleStream = () => {
    const next = !isStreaming;
    setIsStreaming(next);
    trackEvent('stream_toggle', {
      stream_state: next ? 'on' : 'off',
      tab_name: activeTab,
    });
  };

  const handleSelectCounter = (counterId: string, meta?: any, sourceSurface = 'dashboard') => {
    if (!counterId) {
      setSelectedCounterId('');
      setSelectedCounterMeta(null);
      setShowDetailsModal(false);
      syncDeepLinkUrl({
        tab: activeTab,
        station: '',
        compare: compareCounterId,
        lang,
      });
      return;
    }

    const foundMeta =
      meta ||
      devicesList.find((d: any) => d.properties?.device_name === counterId || d.id === counterId);
    const stationInfo = getStationById(counterId);
    setSelectedCounterId(counterId);
    setSelectedCounterMeta(foundMeta);
    setShowDetailsModal(true);
    syncDeepLinkUrl({
      tab: activeTab,
      station: counterId,
      compare: compareCounterId,
      lang,
    });
    trackEvent('station_open', {
      station_id: counterId,
      corridor_id: stationInfo?.corridor,
      source_surface: sourceSurface,
    });
  };

  const handleCompareCounter = (counterId: string) => {
    const nextCompare = compareCounterId === counterId ? '' : counterId;
    setCompareCounterId(nextCompare);
    syncDeepLinkUrl({
      tab: activeTab,
      station: selectedCounterId,
      compare: nextCompare,
      lang,
    });
    if (nextCompare) {
      trackEvent('station_duel', {
        station_id: selectedCounterId || 'CB1142',
        compare_station_id: nextCompare,
        action: 'compare_banner',
      });
    }
  };

  const handleSendMessage = async (
    e?: React.FormEvent,
    forceInput?: string,
    type: 'text' | 'high-think' | 'low-latency' = 'text',
  ) => {
    if (e) e.preventDefault();
    const text = forceInput || chatInput;
    if (!text.trim()) return;

    trackEvent('ai_ask', {
      chat_mode: chatMode,
      prompt_type: type,
      ui_lang: lang,
    });

    setChatInput('');
    setIsLoading(true);

    if (chatMode === 'image' && !forceInput) {
      setChatMode('chat');
      setChatMessages((prev) => [
        ...prev,
        { role: 'user', text: t('gracqImagePromptPrefix', { prompt: text }) },
      ]);
      try {
        const res = await fetch('/api/image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: text, aspectRatio: '16:9', lang }),
        });
        const data = await res.json();
        if (data.imageUrl) {
          setChatMessages((prev) => [...prev, { role: 'model', text: data.imageUrl, type: 'image' }]);
        } else {
          setChatMessages((prev) => [...prev, { role: 'model', text: t('gracqImageFailed') }]);
        }
      } catch (err) {
        console.error(err);
        setChatMessages((prev) => [...prev, { role: 'model', text: t('gracqError') }]);
      } finally {
        setIsLoading(false);
      }
      return;
    }

    if (chatMode === 'map' && !forceInput) {
      setChatMode('chat');
      setChatMessages((prev) => [
        ...prev,
        { role: 'user', text: t('gracqMapQueryPrefix', { prompt: text }) },
      ]);
      try {
        const res = await fetch('/api/maps-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: text, lang }),
        });
        const data = await res.json();
        const urlsText =
          data.urls && data.urls.length > 0
            ? `\n\n**${t('gracqMapSourcesHeading')}**\n${data.urls.map((u: string) => `- ${u}`).join('\n')}`
            : '';
        setChatMessages((prev) => [...prev, { role: 'model', text: data.text + urlsText, type: 'map' }]);
      } catch (err) {
        console.error(err);
        setChatMessages((prev) => [...prev, { role: 'model', text: t('gracqError') }]);
      } finally {
        setIsLoading(false);
      }
      return;
    }

    setChatMessages((prev) => [...prev, { role: 'user', text }]);

    try {
      let endpoint = '/api/chat';
      let body: Record<string, unknown> = {
        messages: [...chatMessages, { role: 'user', text }],
        lang,
      };

      if (type === 'high-think') {
        body.thinking = true;
      } else if (type === 'low-latency') {
        endpoint = '/api/stats-analysis';
        body = { dataContext: text, lang };
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();

      setChatMessages((prev) => [...prev, { role: 'model', text: data.text || data.error }]);
    } catch {
      setChatMessages((prev) => [...prev, { role: 'model', text: t('gracqError') }]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleGenerateImage = () => {
    setChatMode((prev) => (prev === 'image' ? 'chat' : 'image'));
    if (chatMode !== 'image') setChatInput(t('gracqSampleImagePrompt'));
  };

  const handleMapsGrounding = () => {
    setChatMode((prev) => (prev === 'map' ? 'chat' : 'map'));
    if (chatMode !== 'map') setChatInput(t('gracqSampleMapPrompt'));
  };

  // Corridor & Ecological Impact Intelligence (memoized client-side rollup)
  const corridorReport = useMemo(() => computeCorridorIntelligence(bikeData), [bikeData]);

  // Dashboard reconciled totals (single source of truth shared between Hero, EcoImpactTicker & ShareSnapshotModal)
  const dashboardMetrics = useMemo(() => {
    const REFERENCE_2026_MONTHS = [
      750000, 790000, 1195000, 1200000, 1165000, 1415000, 1110000, 1105000, 1410000, 1290000,
      1140000, 940000,
    ];
    const nowUtc = new Date();
    const curMonthIdx = nowUtc.getUTCMonth();
    const curDay = nowUtc.getUTCDate();
    const daysInCurMonth = new Date(
      Date.UTC(nowUtc.getUTCFullYear(), curMonthIdx + 1, 0),
    ).getUTCDate();

    const hasLiveBikeData = Boolean(bikeData && typeof bikeData === 'object' && Object.keys(bikeData).length > 0);
    const liveTodaySum = hasLiveBikeData ? corridorReport.networkTotals.dayCount : 0;
    const liveHourSum = hasLiveBikeData ? corridorReport.networkTotals.hourCount : 0;

    const dailyPace = Math.round(REFERENCE_2026_MONTHS[curMonthIdx] / daysInCurMonth);
    const completedDaysInMonth = Math.max(0, curDay - 1);
    const completedMonthsSum = REFERENCE_2026_MONTHS.slice(0, curMonthIdx).reduce(
      (a, b) => a + b,
      0,
    );
    const reconciledYtdTotal =
      completedMonthsSum + completedDaysInMonth * dailyPace + liveTodaySum;

    const selectedEntry = selectedCounterId ? bikeData?.[selectedCounterId] : null;
    const heroDisplayNumber = selectedCounterId
      ? (typeof selectedEntry?.year_cnt === 'number' ? selectedEntry.year_cnt : null)
      : hasLiveBikeData
        ? reconciledYtdTotal
        : null;
    const heroTodayNumber = selectedCounterId
      ? (typeof selectedEntry?.day_cnt === 'number' ? selectedEntry.day_cnt : null)
      : hasLiveBikeData
        ? liveTodaySum
        : null;
    const heroHourNumber = selectedCounterId
      ? (typeof selectedEntry?.hour_cnt === 'number' ? selectedEntry.hour_cnt : null)
      : hasLiveBikeData
        ? liveHourSum
        : null;

    return {
      hasLiveBikeData,
      curMonthIdx,
      curDay,
      dailyPace,
      reconciledYtdTotal,
      effectiveTodayCount: liveTodaySum,
      effectiveHourCount: liveHourSum,
      heroDisplayNumber,
      heroTodayNumber,
      heroHourNumber,
    };
  }, [bikeData, corridorReport, selectedCounterId]);

  const topPodiumStations = useMemo(() => {
    if (!dashboardMetrics.hasLiveBikeData) return [];
    const stationMetaMap = new Map(STATIONS.map((s) => [s.id, s]));
    const badges = [`🥇 ${t('rank1')}`, `🥈 ${t('rank2')}`, `🥉 ${t('rank3')}`];
    return [...corridorReport.stations]
      .filter((s) => s.liveDayCount > 0)
      .sort((a, b) => b.liveDayCount - a.liveDayCount)
      .slice(0, 3)
      .map((s, idx) => {
        const meta = stationMetaMap.get(s.stationId);
        return {
          cId: s.stationId,
          name: meta ? `${meta.street}, ${meta.postalCode}` : s.shortLabel,
          count: s.liveDayCount,
          badge: badges[idx] || `#${idx + 1}`,
          speed: `${(meta?.avgSpeedKmh ?? 18.5).toFixed(1)} km/h`,
        };
      });
  }, [corridorReport.stations, dashboardMetrics.hasLiveBikeData, t]);

  const isBikeStale = bikeDataSource === 'stale-cache' || bikeDataSource === 'fallback';
  const isWeatherStale = Boolean(realWeather?.stale || realWeather?.source === 'fallback');
  const isDataStale = isOffline || isBikeStale || isWeatherStale;

  // Base theme classes
  const isDark = theme === 'dark';
  const bgClass = isDark ? 'bg-[#05070A] text-slate-100' : 'bg-slate-50 text-slate-900';
  const cardBgClass = isDark
    ? 'bg-white/[0.03] border-white/10 text-white'
    : 'bg-white border-slate-200 text-slate-900 shadow-sm';
  const meshDark2 = 'bg-blue-600/10 blur-[150px]';
  const meshLight2 = 'bg-blue-300/30 blur-[150px]';

  // Fallback counter list
  const activeDevices =
    devicesList.length > 0
      ? devicesList
      : [
          { id: 'CB1101', properties: { device_name: 'CB1101', road_en: 'Avenue des Arts 26' } },
          { id: 'CB1142', properties: { device_name: 'CB1142', road_en: 'Rue de la Loi 130' } },
          { id: 'CB1143', properties: { device_name: 'CB1143', road_en: 'Rue de la Loi 145' } },
          { id: 'CB2105', properties: { device_name: 'CB2105', road_en: 'Boulevard Poincaré 75' } },
          { id: 'CAT17', properties: { device_name: 'CAT17', road_en: 'Quai de Veeweyde 11' } },
          { id: 'CB02411', properties: { device_name: 'CB02411', road_en: 'Chaussée de Vilvorde' } },
          { id: 'CB1599', properties: { device_name: 'CB1599', road_en: 'Avenue Franklin Roosevelt 48' } },
          { id: 'CB1699', properties: { device_name: 'CB1699', road_en: 'Avenue Franklin Roosevelt 19' } },
          { id: 'CEE016', properties: { device_name: 'CEE016', road_en: 'Avenue Général Jacques 210' } },
          { id: 'CEK049', properties: { device_name: 'CEK049', road_en: 'Boulevard Général Jacques VUB' } },
          { id: 'CEK18', properties: { device_name: 'CEK18', road_en: 'Avenue de Tervueren 28' } },
          { id: 'CEK31', properties: { device_name: 'CEK31', road_en: 'Avenue des Nerviens 135' } },
          { id: 'CEV011', properties: { device_name: 'CEV011', road_en: 'Avenue Léopold III' } },
          { id: 'CJE181', properties: { device_name: 'CJE181', road_en: "Avenue de l'Exposition" } },
          { id: 'CJM90', properties: { device_name: 'CJM90', road_en: 'Quai des Charbonnages 8' } },
          { id: 'CLW239', properties: { device_name: 'CLW239', road_en: 'Boulevard de la Woluwe 34' } },
          { id: 'COM205', properties: { device_name: 'COM205', road_en: 'Boulevard du Souverain 213' } },
          { id: 'CVT387', properties: { device_name: 'CVT387', road_en: 'Rue de Hal 164' } },
        ];

  const primaryCompareId = selectedCounterId || 'CB1142';

  return (
    <MotionConfig reducedMotion="user">
    <div
      className={`w-full h-full font-sans overflow-hidden flex flex-col relative transition-colors duration-300 ${bgClass}`}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-emerald-600 focus:text-white focus:text-xs focus:font-bold focus:shadow-lg"
      >
        {t('skipToMainContent')}
      </a>

      {/* Bottom Background Mesh Gradient Only */}
      <div
        className={`absolute bottom-[-10%] right-[-10%] w-[60%] h-[60%] rounded-full transition-all pointer-events-none ${
          isDark ? meshDark2 : meshLight2
        }`}
      />

      {/* Full Page Width Top Navigation Header (Mobile-Responsive) */}
      <header
        className={`fixed top-0 left-0 right-0 w-full min-h-16 z-40 px-3 sm:px-6 py-2 border-b backdrop-blur-xl transition-all flex flex-wrap items-center justify-between gap-2 shadow-sm ${
          isDark
            ? 'bg-[#15171A]/95 border-white/10 shadow-black/60'
            : 'bg-white/95 border-slate-200 shadow-slate-200/60'
        }`}
      >
        {/* Left Aligned Items: Logo, Title, Stream Toggle, Counter Selector */}
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <a
            href="https://fb.netdev.be"
            target="_self"
            className="flex items-center gap-2.5 pr-2 sm:pr-3 border-r border-slate-500/20 hover:opacity-85 transition-opacity"
            title="Open fb.netdev.be"
          >
            <img
              src="/images/fire_bike_logo.png"
              alt="Fire Bike Logo"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full object-cover border-2 border-amber-400/80 shadow-lg shadow-amber-500/30"
            />
            <span className="font-black text-xs sm:text-sm tracking-wide bg-gradient-to-r from-amber-400 via-emerald-400 to-teal-400 bg-clip-text text-transparent whitespace-nowrap">
              {t('appTitle')}
            </span>
          </a>

          {/* Real-time Streaming ON / OFF Toggle Button (Default OFF) */}
          <button
            type="button"
            onClick={handleToggleStream}
            className={`px-2.5 py-1 text-[10px] sm:text-[11px] font-bold rounded-full flex items-center gap-1.5 transition-all cursor-pointer border ${
              isStreaming
                ? 'bg-emerald-500/20 text-emerald-500 border-emerald-500/40 shadow-sm shadow-emerald-500/20'
                : 'bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-500/20 hover:text-slate-900 dark:hover:text-white'
            }`}
            title={isStreaming ? t('streamOnTooltip') : t('streamOffTooltip')}
            aria-pressed={isStreaming}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isStreaming ? 'bg-emerald-500 animate-ping' : 'bg-slate-500'
              }`}
            />
            {isStreaming ? t('streamOn') : t('streamOff')}
          </button>

          {/* Counter Dropdown Selector */}
          <div className="hidden md:flex items-center">
            <select
              aria-label={t('allCounters', { count: activeDevices.length })}
              value={selectedCounterId}
              onChange={(e) => handleSelectCounter(e.target.value, undefined, 'header_select')}
              className={`px-3 py-1 text-xs font-bold rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 cursor-pointer border transition-all max-w-[240px] ${
                isDark
                  ? 'bg-black/80 border-white/20 text-emerald-400 hover:border-emerald-500'
                  : 'bg-slate-100 border-slate-300 text-emerald-700 hover:border-emerald-500'
              }`}
            >
              <option value="">🚴 {t('allCounters', { count: activeDevices.length })}</option>
              {activeDevices.map((dev: any) => {
                const cId = dev.properties?.device_name || dev.id;
                const shortLabel =
                  SHORT_STATION_LABELS[cId] || `${cId} — ${dev.properties?.road_en || cId}`;
                return (
                  <option key={cId} value={cId}>
                    {shortLabel}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {/* Right Aligned Items: Nav Links, Language Switcher, Share, Info, Theme Switcher */}
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <nav className="flex items-center gap-1" aria-label={t('mainNavAria')}>
            {(
              [
                { tab: 'dashboard', path: '/dashboard', label: t('navDashboard') },
                { tab: 'hotspots', path: '/map', label: t('navMap') },
                { tab: 'analytics', path: '/stats', label: t('navStats') },
                { tab: 'help', path: '/help', label: t('navHelp') },
                { tab: 'docs', path: '/docs', label: t('navDocs'), isDocs: true },
              ] as const
            ).map((item) => {
              const isActive = activeTab === item.tab;
              const activePillClass =
                item.tab === 'help'
                  ? isDark
                    ? 'bg-emerald-500/20 border border-emerald-500/30'
                    : 'bg-emerald-100'
                  : item.tab === 'docs'
                    ? isDark
                      ? 'bg-blue-500/30 border border-blue-500/40'
                      : 'bg-blue-100'
                    : isDark
                      ? 'bg-white/10'
                      : 'bg-slate-200 shadow-sm';
              const textClass = isActive
                ? item.tab === 'help'
                  ? isDark
                    ? 'text-emerald-400'
                    : 'text-emerald-800'
                  : item.tab === 'docs'
                    ? isDark
                      ? 'text-blue-400'
                      : 'text-blue-800'
                    : isDark
                      ? 'text-white'
                      : 'text-slate-900'
                : item.tab === 'docs'
                  ? isDark
                    ? 'text-blue-400 hover:text-blue-300'
                    : 'text-blue-700 hover:text-blue-900'
                  : isDark
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-500 hover:text-slate-900';

              return (
                <a
                  key={item.tab}
                  href={item.path}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={(e) => handleTabChange(item.tab, item.path, e)}
                  className={`relative px-2.5 py-1 rounded-full text-xs font-bold transition-colors ${textClass} ${
                    !isActive && item.tab === 'docs'
                      ? isDark
                        ? 'bg-blue-500/15 hover:bg-blue-500/25'
                        : 'bg-blue-50 hover:bg-blue-100'
                      : ''
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="active-nav-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className={`absolute inset-0 rounded-full ${activePillClass}`}
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-1">
                    {'isDocs' in item && item.isDocs && <BookOpen size={13} />}
                    {item.label}
                  </span>
                </a>
              );
            })}
          </nav>

          {/* Trilingual EN / FR / NL Switcher */}
          <div
            role="group"
            aria-label={t('languageLabel')}
            className={`flex items-center p-0.5 rounded-full border text-[10px] font-black ${
              isDark ? 'bg-black/50 border-white/10' : 'bg-slate-100 border-slate-200'
            }`}
          >
            {SUPPORTED_LANGS.map((code) => {
              const active = lang === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleLanguageChange(code)}
                  aria-pressed={active}
                  title={LANG_LABELS[code].native}
                  className={`relative px-2 py-0.5 rounded-full transition-colors cursor-pointer ${
                    active
                      ? 'text-white'
                      : isDark
                        ? 'text-slate-400 hover:text-white'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="active-lang-pill"
                      transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                      className="absolute inset-0 rounded-full bg-emerald-600 shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{LANG_LABELS[code].short}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 pl-1.5 border-l border-slate-500/20">
            <button
              type="button"
              onClick={() => {
                trackEvent('cta_click', { cta_id: 'header_share_pulse', tab_name: activeTab });
                openShareModal();
              }}
              className={`p-1.5 rounded-full transition-all cursor-pointer ${
                isDark
                  ? 'hover:bg-white/10 text-emerald-400'
                  : 'hover:bg-emerald-50 text-emerald-700'
              }`}
              title={t('sharePulse')}
              aria-label={t('sharePulse')}
            >
              <Share2 size={15} />
            </button>
            <button
              type="button"
              onClick={() => {
                trackEvent('cta_click', { cta_id: 'header_info_modal', tab_name: activeTab });
                setShowInfoModal(true);
              }}
              className={`p-1.5 rounded-full transition-all cursor-pointer ${
                isDark ? 'hover:bg-white/10 text-slate-300' : 'hover:bg-slate-100 text-slate-600'
              }`}
              title={t('dataSourcesTitle')}
              aria-label={t('dataSourcesTitle')}
            >
              <Info size={15} />
            </button>
            <div
              className={`flex items-center gap-1 p-1 rounded-full ${
                isDark ? 'bg-black/50' : 'bg-slate-200/80'
              }`}
            >
              <button
                type="button"
                onClick={() => toggleTheme('light')}
                className={`p-1 rounded-full transition-all cursor-pointer ${
                  !isDark
                    ? 'bg-white shadow-md text-amber-500 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
                title={t('lightMode')}
                aria-label={t('lightMode')}
              >
                <Sun size={13} />
              </button>
              <button
                type="button"
                onClick={() => toggleTheme('dark')}
                className={`p-1 rounded-full transition-all cursor-pointer ${
                  isDark
                    ? 'bg-[#2A2D35] shadow-lg text-blue-400 font-bold'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
                title={t('darkMode')}
                aria-label={t('darkMode')}
              >
                <Moon size={13} />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Floating Trigger for Gracq AI (When Panel is Folded Away) */}
      {!isChatOpen && (
        <button
          type="button"
          onClick={() => {
            trackEvent('cta_click', { cta_id: 'open_gracq_ai', tab_name: activeTab });
            setIsChatOpen(true);
          }}
          className="fixed bottom-16 right-4 sm:right-6 z-40 px-4 py-2.5 bg-blue-600 text-white rounded-2xl font-bold text-xs flex items-center gap-2 shadow-2xl hover:bg-blue-500 transition-all border border-blue-400/40 hover:scale-105 cursor-pointer"
        >
          <Sparkles size={16} className="text-amber-300 animate-pulse" /> {t('gracqAssistant')}
        </button>
      )}

      {/* Scrollable Main Content Container */}
      <main id="main-content" tabIndex={-1} className="flex-1 w-full relative z-10 overflow-y-auto custom-scrollbar outline-none">
        <section className="w-full flex flex-col gap-5 sm:gap-6 p-4 sm:p-6 pt-28 sm:pt-20 pb-16 transition-all duration-300">
          {/* Stale-Data / Offline Indicator Banner */}
          {isDataStale && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-2xl border px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap text-xs ${
                isDark
                  ? 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                  : 'bg-amber-50 border-amber-300 text-amber-900'
              }`}
            >
              <div className="flex items-center gap-2">
                <AlertTriangle size={15} className="text-amber-500 shrink-0" />
                <span className="font-semibold">
                  {isOffline
                    ? t('staleDataOffline')
                    : isBikeStale && isWeatherStale
                      ? t('staleDataBanner')
                      : isBikeStale
                        ? t('staleBikeBanner')
                        : t('staleWeatherBanner')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  fetchBikeData();
                  handleWeatherRefresh();
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-bold text-[11px] flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RefreshCw size={12} /> {t('staleDataRetry')}
              </button>
            </div>
          )}

          {/* DYNAMIC TAB CONTENT */}
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="flex flex-col gap-5 sm:gap-6"
            >
              <Suspense fallback={<TabSkeleton isDark={isDark} />}>
          {activeTab === 'dashboard' && (
            <>
              {/* SIDE-BY-SIDE ROW 1 (RESPONSIVE): TOTAL FLOW (12 -> lg:7) + RIDEABILITY CARD (12 -> lg:5) */}
              <div className="grid grid-cols-12 gap-4 sm:gap-6 flex-none">
                {/* Brussels Total Flow Card */}
                <div
                  className={`col-span-12 lg:col-span-7 border backdrop-blur-2xl rounded-3xl p-5 relative overflow-hidden transition-colors flex flex-col justify-between gap-4 ${cardBgClass}`}
                >
                  <div className="flex justify-between items-start relative z-10 flex-wrap gap-3">
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.2em] text-emerald-600 dark:text-emerald-500 font-bold mb-1">
                        {selectedCounterId
                          ? t('counterActiveLabel', { id: selectedCounterId })
                          : t('totalFlowLabel', {
                              month: getMonthShort(dashboardMetrics.curMonthIdx),
                              day: dashboardMetrics.curDay,
                            })}
                      </p>
                      <h1
                        className={`text-4xl sm:text-5xl font-black tracking-tighter tabular-nums ${
                          isDark ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        {dashboardMetrics.heroDisplayNumber !== null
                          ? formatNumber(dashboardMetrics.heroDisplayNumber)
                          : '—'}
                      </h1>
                      <div className="flex items-center gap-2 mt-2.5 flex-wrap tabular-nums">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1.5 ${
                            isStreaming
                              ? 'bg-emerald-500/20 text-emerald-500'
                              : 'bg-slate-500/20 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              isStreaming ? 'bg-emerald-500 animate-ping' : 'bg-slate-500'
                            }`}
                          />
                          {isStreaming ? t('liveStreamActive') : t('liveStreamOff')}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-500/15 text-blue-600 dark:text-blue-400">
                          {dashboardMetrics.heroTodayNumber !== null
                            ? t('todayLive', { count: formatNumber(dashboardMetrics.heroTodayNumber) })
                            : isBikeLoading
                              ? t('ecoLoading')
                              : t('todayUnavailable')}
                        </span>
                        {dashboardMetrics.heroHourNumber !== null && (
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                            {t('pastHour', { count: formatNumber(dashboardMetrics.heroHourNumber) })}
                          </span>
                        )}
                        <span
                          className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
                        >
                          {t('fullYearProj')} <strong className="tabular-nums">13.51M</strong> {t('yoyGrowth')}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-2 tabular-nums">
                        {t('heroProvenance', {
                          source:
                            bikeDataSource === 'stale-cache'
                              ? t('sourceStale')
                              : bikeDataSource === 'cache'
                                ? t('sourceCache')
                                : bikeDataSource === 'fallback'
                                  ? bikeObservedAt
                                    ? t('sourceFallback')
                                    : t('sourceUnavailable')
                                  : t('sourceLive'),
                          time: bikeObservedAt || '—',
                        })}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          trackEvent('cta_click', { cta_id: 'hero_share_pulse', tab_name: activeTab });
                          openShareModal();
                        }}
                        className={`px-3 py-2 rounded-2xl border font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer ${
                          isDark
                            ? 'bg-white/5 border-white/15 hover:border-emerald-400 text-emerald-300'
                            : 'bg-emerald-50 border-emerald-200 hover:border-emerald-500 text-emerald-800'
                        }`}
                      >
                        <Share2 size={14} /> {t('sharePulse')}
                      </button>

                      {selectedCounterId && (
                        <button
                          type="button"
                          onClick={() => setShowDetailsModal(true)}
                          className="px-3.5 py-2 bg-emerald-500 text-white rounded-2xl font-bold text-xs flex items-center gap-1 shadow-lg shadow-emerald-500/20 hover:bg-emerald-600 transition-all cursor-pointer"
                        >
                          {t('inspectDetails')} &rarr;
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Mobile Counter Selector */}
                  <div className="md:hidden">
                    <select
                      aria-label={t('allCounters', { count: activeDevices.length })}
                      value={selectedCounterId}
                      onChange={(e) => handleSelectCounter(e.target.value, undefined, 'mobile_select')}
                      className={`w-full px-3 py-2 text-xs font-bold rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 border ${
                        isDark
                          ? 'bg-black/60 border-white/20 text-emerald-400'
                          : 'bg-slate-100 border-slate-300 text-emerald-700'
                      }`}
                    >
                      <option value="">🚴 {t('allCounters', { count: activeDevices.length })}</option>
                      {activeDevices.map((dev: any) => {
                        const cId = dev.properties?.device_name || dev.id;
                        const shortLabel =
                          SHORT_STATION_LABELS[cId] || `${cId} — ${dev.properties?.road_en || cId}`;
                        return (
                          <option key={cId} value={cId}>
                            {shortLabel}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {/* Hero Bottom 3-Column Summary Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-500/15">
                    {(() => {
                      const targetPct = Math.min(
                        100,
                        Math.max(0, (dashboardMetrics.reconciledYtdTotal / 13_510_000) * 100),
                      );
                      const leadingCorridor = corridorReport.corridors[0];
                      const leadingName = leadingCorridor
                        ? localizeCorridor(leadingCorridor.corridor)
                        : localizeCorridor('eu-quarter');
                      return (
                        <>
                          <div
                            className={`rounded-2xl p-3 border ${
                              isDark ? 'bg-black/25 border-white/10' : 'bg-slate-50 border-slate-200/80'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              <span className="truncate">{t('heroTargetProgress')}</span>
                              <span className="text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                                {targetPct.toFixed(1)}%
                              </span>
                            </div>
                            <div
                              className="w-full h-1.5 rounded-full bg-slate-500/20 overflow-hidden mt-2"
                              role="progressbar"
                              aria-valuenow={Math.round(targetPct)}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-label={t('heroTargetProgress')}
                            >
                              <div
                                className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                                style={{ width: `${targetPct}%` }}
                              />
                            </div>
                            <p className="text-[11px] font-bold mt-1.5 text-slate-700 dark:text-slate-200 tabular-nums truncate">
                              {formatNumber(dashboardMetrics.reconciledYtdTotal)} / 13.51M
                            </p>
                          </div>

                          <div
                            className={`rounded-2xl p-3 border ${
                              isDark ? 'bg-black/25 border-white/10' : 'bg-slate-50 border-slate-200/80'
                            }`}
                          >
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                              {t('heroLeadingCorridor')}
                            </p>
                            <p className="text-xs sm:text-sm font-black mt-1 truncate">
                              {dashboardMetrics.hasLiveBikeData ? leadingName : '—'}
                            </p>
                            <p className="text-[11px] font-bold text-blue-600 dark:text-blue-400 tabular-nums mt-0.5">
                              {dashboardMetrics.hasLiveBikeData
                                ? `${formatNumber(leadingCorridor?.totalDayCount ?? 0)} ${t('bikesUnit')}`
                                : '—'}
                            </p>
                          </div>

                          <div
                            className={`rounded-2xl p-3 border ${
                              isDark ? 'bg-black/25 border-white/10' : 'bg-slate-50 border-slate-200/80'
                            }`}
                          >
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                              {t('heroActiveNetwork')}
                            </p>
                            <p className="text-xs sm:text-sm font-black mt-1 tabular-nums">
                              {dashboardMetrics.hasLiveBikeData
                                ? t('analyticsStationsRatio', {
                                    active: corridorReport.networkTotals.activeStations,
                                    total: corridorReport.networkTotals.totalStations,
                                  })
                                : '—'}
                            </p>
                            <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                              {t('heroYtdDailyAvg', { count: formatNumber(dashboardMetrics.dailyPace) })}
                            </p>
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  {/* Deep-Linkable Station Comparison Strip (?compare=...) */}
                  {compareCounterId && (
                    <div
                      className={`rounded-2xl p-3 border flex items-center justify-between gap-3 flex-wrap text-xs ${
                        isDark
                          ? 'bg-blue-950/35 border-blue-500/30 text-slate-100'
                          : 'bg-blue-50 border-blue-200 text-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <ArrowLeftRight size={14} className="text-blue-500 shrink-0" />
                        <span className="font-bold">
                          {t('comparingBanner', {
                            primary: primaryCompareId,
                            secondary: compareCounterId,
                          })}
                        </span>
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold tabular-nums">
                          {primaryCompareId}:{' '}
                          {formatNumber(bikeData?.[primaryCompareId]?.day_cnt ?? 0)}
                        </span>
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded-lg bg-blue-500/15 text-blue-600 dark:text-blue-400 font-bold tabular-nums">
                          {compareCounterId}:{' '}
                          {formatNumber(bikeData?.[compareCounterId]?.day_cnt ?? 0)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCompareCounter(compareCounterId)}
                        className="px-2 py-1 rounded-lg bg-slate-500/20 hover:bg-slate-500/30 text-[11px] font-bold cursor-pointer"
                      >
                        {t('clearCompare')}
                      </button>
                    </div>
                  )}
                </div>

                {/* Brussels Smart Rideability Card (col-span-12 lg:col-span-5) */}
                <RideabilityCard
                  weather={realWeather}
                  isLoading={isWeatherLoading}
                  onRefresh={handleWeatherRefresh}
                  isDark={isDark}
                />
              </div>

              {/* ROW 2: LIVE ECOLOGICAL IMPACT & CORRIDOR PULSE TICKER */}
              <EcoImpactTicker
                report={corridorReport}
                isDark={isDark}
                isLoading={isBikeLoading}
                hasLiveData={dashboardMetrics.hasLiveBikeData}
                dataSource={bikeDataSource}
                observedAt={bikeObservedAt}
                onSelectStation={(stationId) => handleSelectCounter(stationId, undefined, 'eco_ticker')}
                onOpenShare={openShareModal}
              />

              {/* ROW 3: LEADERBOARD PODIUM */}
              <div className={`p-5 sm:p-6 rounded-3xl border transition-colors ${cardBgClass}`}>
                <div className="flex justify-between items-center mb-4 flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <Award className="text-amber-500" size={20} />
                    <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {t('busiestCorridors')}
                    </h3>
                  </div>
                  <a
                    href="/map"
                    onClick={(e) => {
                      trackEvent('cta_click', { cta_id: 'leaderboard_view_map', tab_name: activeTab });
                      handleTabChange('hotspots', '/map', e);
                    }}
                    className="text-xs font-bold text-emerald-600 dark:text-emerald-500 hover:underline flex items-center gap-1"
                  >
                    {t('viewComparativeMap')} &rarr;
                  </a>
                </div>

                {topPodiumStations.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {topPodiumStations.map((item) => {
                      const pInfo = COUNTER_PHOTOS[item.cId];
                      return (
                        <button
                          key={item.cId}
                          type="button"
                          aria-label={`${item.cId} ${item.name}`}
                          onClick={() => handleSelectCounter(item.cId, undefined, 'leaderboard')}
                          className={`text-left rounded-2xl overflow-hidden border cursor-pointer group transition-all ${
                            isDark
                              ? 'border-white/10 bg-white/5 hover:border-emerald-500'
                              : 'border-slate-200 bg-slate-50 hover:border-emerald-500 shadow-sm'
                          }`}
                        >
                          <div className="h-28 w-full relative overflow-hidden bg-slate-800">
                            <img
                              src={pInfo?.photo || `/images/counters/${item.cId}.webp`}
                              alt={t('stationAltSuffix', { label: `${item.cId} — ${item.name}` })}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                              onError={(e: any) => {
                                e.target.src = `/images/counters/${item.cId}.jpg`;
                              }}
                            />
                            <div className="absolute top-2 left-2 px-2 py-0.5 bg-black/70 backdrop-blur-md rounded-md text-[10px] font-bold text-amber-400">
                              {item.badge}
                            </div>
                          </div>
                          <div className="p-3.5">
                            <span className="text-[10px] font-mono font-bold text-emerald-600 dark:text-emerald-500">
                              {item.cId}
                            </span>
                            <h4 className="text-xs font-bold truncate">{item.name}</h4>
                            <div className="flex justify-between items-center mt-2 pt-2 border-t border-slate-500/20">
                              <span className="text-sm font-black text-blue-600 dark:text-blue-500 tabular-nums">
                                {formatNumber(item.count)} {t('bikesUnit')}
                              </span>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1 tabular-nums">
                                <Gauge size={10} /> {item.speed}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : isBikeLoading ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 animate-pulse" aria-label={t('ecoLoading')}>
                    <div className="h-44 rounded-2xl bg-slate-500/15" />
                    <div className="h-44 rounded-2xl bg-slate-500/15" />
                    <div className="h-44 rounded-2xl bg-slate-500/15" />
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('ecoUnavailable')}
                  </p>
                )}
              </div>

              {/* ROW 4: STATION GRID */}
              <div className={`border p-5 sm:p-6 rounded-3xl transition-colors ${cardBgClass}`}>
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {t('allStations', { count: activeDevices.length })}
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {activeDevices.map((dev: any) => {
                    const cId = dev.properties?.device_name || dev.id;
                    const shortLabel =
                      SHORT_STATION_LABELS[cId] || `${cId} — ${dev.properties?.road_en || cId}`;
                    const pInfo = COUNTER_PHOTOS[cId];
                    const liveMetric = bikeData?.[cId];
                    const dayCnt = liveMetric?.day_cnt;
                    const isSel = selectedCounterId === cId;
                    const isComparing = compareCounterId === cId;
                    const districtLabel = pInfo?.district
                      ? localizeCommune(pInfo.district)
                      : t('cityBrussels');

                    return (
                      <article
                        key={cId}
                        className={`rounded-2xl border overflow-hidden group transition-all flex flex-col ${
                          isSel
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : isComparing
                              ? 'border-blue-500 bg-blue-500/10'
                              : isDark
                                ? 'border-white/10 bg-white/5 hover:border-emerald-500/50'
                                : 'border-slate-200 bg-slate-50 hover:border-emerald-500/50 shadow-sm'
                        }`}
                      >
                        <button
                          type="button"
                          aria-label={shortLabel}
                          onClick={() => handleSelectCounter(cId, dev, 'station_grid')}
                          className="text-left w-full cursor-pointer flex-1 flex flex-col"
                        >
                          <div className="h-28 w-full relative overflow-hidden bg-slate-800">
                            <img
                              src={pInfo?.photo || `/images/counters/${cId}.webp`}
                              alt={t('stationAltSuffix', { label: shortLabel })}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                              onError={(e: any) => {
                                e.target.src = `/images/counters/${cId}.jpg`;
                              }}
                            />
                            <div className="absolute top-2 right-2 px-2 py-0.5 bg-black/70 backdrop-blur-md rounded-md text-[10px] font-bold text-white">
                              {districtLabel}
                            </div>
                          </div>

                          <div className="p-3 pb-2 flex-1">
                            <div className="flex justify-between items-center gap-2">
                              <span className="text-[10px] font-mono font-bold text-emerald-600 dark:text-emerald-500">
                                {cId}
                              </span>
                              {dayCnt !== undefined && (
                                <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 bg-blue-500/10 px-1.5 py-0.5 rounded tabular-nums">
                                  {t('todayCount', { count: formatNumber(dayCnt) })}
                                </span>
                              )}
                            </div>
                            <h4 className="text-xs font-bold mt-0.5 truncate">{shortLabel}</h4>
                            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1">
                              <MapPin size={10} className="text-emerald-500" /> {t('inspectHistory')}
                            </p>
                          </div>
                        </button>

                        <div className="px-3 pb-3 pt-1 flex justify-end border-t border-slate-500/10">
                          <button
                            type="button"
                            onClick={() => handleCompareCounter(cId)}
                            className={`text-[10px] font-bold px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                              isComparing
                                ? 'bg-blue-600 text-white border-blue-500'
                                : isDark
                                  ? 'bg-white/5 text-slate-300 border-white/15 hover:border-blue-400'
                                  : 'bg-white text-slate-600 border-slate-200 hover:border-blue-500'
                            }`}
                            title={t('compareLabel')}
                          >
                            {t('compareLabel')}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {activeTab === 'analytics' && <AnalyticsTab isDark={isDark} cardBgClass={cardBgClass} />}
          {activeTab === 'hotspots' && (
            <MapTab
              isDark={isDark}
              cardBgClass={cardBgClass}
              selectedCounterId={selectedCounterId}
              liveData={bikeData || undefined}
              onSelectCounter={(cId, meta) => handleSelectCounter(cId, meta, 'map')}
            />
          )}
          {activeTab === 'help' && <HelpTab isDark={isDark} cardBgClass={cardBgClass} />}
          {activeTab === 'docs' && <DocsTab isDark={isDark} cardBgClass={cardBgClass} />}
              </Suspense>
            </motion.div>
          </AnimatePresence>
        </section>
      </main>

      {/* Gracq AI Agent Fixed Slide-Over Drawer Panel */}
      <AnimatePresence>
        {isChatOpen && (
          <>
            <motion.div
              key="gracq-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setIsChatOpen(false)}
              className="fixed inset-0 bg-black/45 backdrop-blur-[2px] z-40"
              aria-hidden="true"
            />
            <motion.aside
              key="gracq-drawer"
              role="dialog"
              aria-modal="true"
              aria-label={t('gracqAssistant')}
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 34 }}
              className="fixed top-0 right-0 h-full w-full sm:w-[420px] z-50 shadow-2xl"
            >
        <div
          className={`w-full h-full flex flex-col border-l backdrop-blur-2xl overflow-hidden ${
            isDark
              ? 'bg-[#0f172a]/95 border-white/10 text-white'
              : 'bg-white/95 border-slate-200 text-slate-900'
          }`}
        >
          {/* Drawer Header */}
          <div
            className={`p-4 border-b flex items-center justify-between ${
              isDark ? 'border-white/10 bg-black/40' : 'border-slate-200 bg-slate-100/60'
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="relative">
                <div className="w-10 h-10 bg-blue-600 rounded-xl flex items-center justify-center shadow-inner">
                  <Sparkles className="w-5 h-5 text-white" />
                </div>
                <div className="absolute -bottom-1 -right-1 w-3 h-3 bg-emerald-500 border-2 border-white rounded-full" />
              </div>
              <div>
                <h4 className="font-bold text-sm">{t('gracqAssistant')}</h4>
                <p className="text-[10px] text-blue-500 font-medium">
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
                className={`p-2 rounded-lg transition-colors cursor-pointer ${
                  chatMode === 'map'
                    ? 'bg-emerald-500/20 text-emerald-500 border border-emerald-500/30'
                    : isDark
                      ? 'bg-white/5 hover:bg-white/10 text-slate-300'
                      : 'bg-white hover:bg-slate-100 text-slate-600 shadow-sm'
                }`}
              >
                <MapIcon size={16} />
              </button>
              <button
                type="button"
                onClick={handleGenerateImage}
                title={t('generateImage')}
                aria-label={t('generateImage')}
                className={`p-2 rounded-lg transition-colors cursor-pointer ${
                  chatMode === 'image'
                    ? 'bg-emerald-500/20 text-emerald-500 border border-emerald-500/30'
                    : isDark
                      ? 'bg-white/5 hover:bg-white/10 text-slate-300'
                      : 'bg-white hover:bg-slate-100 text-slate-600 shadow-sm'
                }`}
              >
                <ImageIcon size={16} />
              </button>

              {/* Close / Fold Drawer Button */}
              <button
                type="button"
                onClick={() => setIsChatOpen(false)}
                className={`p-2 rounded-lg transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-white/10 hover:bg-white/20 text-white'
                    : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                }`}
                title={t('closePanel')}
                aria-label={t('closePanel')}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Live Voice 2.0 Status Bar (AudioWorklet + Gapless PCM Queue + GoAway Reconnect) */}
          {(isConnected || isReconnecting || voiceError || goAwayNotice) && (
            <div
              role="status"
              aria-live="polite"
              className={`px-4 py-2 border-b text-[11px] flex flex-col gap-1 ${
                isDark
                  ? 'border-white/10 bg-blue-950/40 text-blue-200'
                  : 'border-blue-100 bg-blue-50 text-blue-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      voiceError
                        ? 'bg-red-500'
                        : isReconnecting
                          ? 'bg-amber-400 animate-pulse'
                          : isSpeaking
                            ? 'bg-emerald-400 animate-ping'
                            : 'bg-emerald-500'
                    }`}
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
                      onClick={() => {
                        trackEvent('voice_session', {
                          action: 'mute',
                          capture_mode: captureMode,
                          ui_lang: lang,
                        });
                        stopAllPlayback();
                      }}
                      className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 font-bold text-[10px] cursor-pointer"
                    >
                      {t('voiceMuteBtn')}
                    </button>
                  )}
                  {isConnected && (
                    <button
                      type="button"
                      onClick={() => {
                        trackEvent('voice_session', {
                          action: 'disconnect',
                          capture_mode: captureMode,
                          ui_lang: lang,
                        });
                        disconnect();
                      }}
                      className="px-2 py-0.5 rounded bg-slate-500/20 hover:bg-slate-500/30 font-bold text-[10px] cursor-pointer"
                    >
                      {t('voiceDisconnectBtn')}
                    </button>
                  )}
                </div>
              </div>
              {(inputTranscript || outputTranscript) && (
                <p className="text-[10px] opacity-85 truncate">
                  {outputTranscript || inputTranscript}
                </p>
              )}
            </div>
          )}

          {/* Chat Messages */}
          <div
            role="log"
            aria-live="polite"
            aria-label={t('gracqAssistant')}
            className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar"
          >
            <div
              className={`p-3 rounded-2xl text-sm leading-relaxed rounded-tl-sm w-[90%] ${
                isDark ? 'bg-black/40 text-slate-300' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {t('gracqWelcome')}
            </div>

            {chatMessages.map((msg, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18 }}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`p-3 rounded-2xl text-sm leading-relaxed max-w-[90%] ${
                    msg.role === 'user'
                      ? 'bg-blue-600 text-white rounded-tr-sm'
                      : isDark
                        ? 'bg-black/40 text-slate-300 rounded-tl-sm'
                        : 'bg-slate-100 text-slate-800 rounded-tl-sm'
                  }`}
                >
                  {msg.type === 'image' ? (
                    <img
                      src={msg.text}
                      alt={t('gracqGeneratedImageAlt')}
                      className="rounded-lg max-w-full"
                    />
                  ) : (
                    <div className="markdown-body text-sm">
                      <ReactMarkdown components={MARKDOWN_COMPONENTS}>{msg.text}</ReactMarkdown>
                    </div>
                  )}
                </div>
              </motion.div>
            ))}
            {isLoading && (
              <div className="flex justify-start">
                <div
                  className={`p-3 rounded-2xl text-sm rounded-tl-sm flex items-center gap-2 ${
                    isDark ? 'bg-black/40 text-slate-400' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  <Loader2 size={14} className="animate-spin" /> {t('gracqThinking')}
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
                type="text"
                aria-label={t('gracqAssistant')}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={
                  chatMode === 'image'
                    ? t('gracqPlaceholderImage')
                    : chatMode === 'map'
                      ? t('gracqPlaceholderMap')
                      : t('gracqPlaceholderChat')
                }
                className={`flex-1 pl-4 pr-10 py-2.5 rounded-xl text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-all ${
                  isDark
                    ? 'bg-white/5 focus:bg-white/10 text-white placeholder:text-slate-500'
                    : 'bg-white border border-slate-300 focus:border-blue-500 text-slate-900 placeholder:text-slate-400 shadow-sm'
                }`}
              />

              {isConnected ? (
                <button
                  type="button"
                  onClick={() => {
                    trackEvent('voice_session', {
                      action: isRecording ? 'stop_recording' : 'start_recording',
                      capture_mode: captureMode,
                      ui_lang: lang,
                    });
                    if (isRecording) {
                      stopRecording();
                    } else {
                      startRecording();
                    }
                  }}
                  className={`absolute right-12 p-1.5 rounded-lg transition-colors cursor-pointer ${
                    isRecording
                      ? 'text-red-500 animate-pulse bg-red-500/10'
                      : isDark
                        ? 'text-slate-400 hover:text-white hover:bg-white/10'
                        : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                  }`}
                  title={isRecording ? t('stopRecording') : t('speakToGracq')}
                  aria-label={isRecording ? t('stopRecording') : t('speakToGracq')}
                >
                  {isRecording ? <MicOff size={16} /> : <Mic size={16} />}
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
                    connect();
                  }}
                  className={`absolute right-12 p-1.5 rounded-lg transition-colors cursor-pointer ${
                    isDark
                      ? 'text-blue-400 hover:text-blue-300 hover:bg-white/10'
                      : 'text-blue-600 hover:text-blue-700 hover:bg-blue-50'
                  }`}
                  title={t('connectVoice')}
                  aria-label={t('connectVoice')}
                >
                  <Mic size={16} />
                </button>
              )}

              <button
                type="submit"
                disabled={!chatInput.trim() || isLoading}
                aria-label={t('gracqSendAria')}
                className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center hover:bg-blue-500 disabled:opacity-50 disabled:hover:bg-blue-600 transition-colors shrink-0 shadow-sm cursor-pointer"
              >
                <Send size={16} />
              </button>
            </form>
          </div>
        </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Info & Data Sources Modal (ARIA + Escape + Backdrop Handler) */}
      <AnimatePresence>
        {showInfoModal && (
          <motion.div
            key="info-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="info-modal-title"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 bg-black/70 backdrop-blur-md z-50 flex items-center justify-center p-4 cursor-pointer"
            onClick={() => setShowInfoModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className={`w-full max-w-lg p-6 rounded-3xl border shadow-2xl cursor-default ${
                isDark
                  ? 'bg-[#0f172a] border-white/20 text-slate-100'
                  : 'bg-white border-slate-200 text-slate-900'
              }`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex justify-between items-center pb-4 border-b border-slate-500/20">
                <h3
                  id="info-modal-title"
                  className={`text-lg font-bold flex items-center gap-2 ${
                    isDark ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  <Info size={18} className="text-emerald-500" /> {t('infoModalTitle')}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowInfoModal(false)}
                  aria-label={t('closeModal')}
                  className={`p-1 rounded-full cursor-pointer ${
                    isDark
                      ? 'hover:bg-white/10 text-slate-400 hover:text-white'
                      : 'hover:bg-slate-100 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <X size={18} />
                </button>
              </div>

              <div className="py-4 space-y-3 text-xs leading-relaxed">
                <p className={isDark ? 'text-slate-300 font-medium' : 'text-slate-600'}>
                  {t('infoModalDesc')}
                </p>

                <div className="space-y-2 pt-2">
                  <a
                    href="https://bike.brussels/"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() =>
                      trackEvent('cta_click', { cta_id: 'info_bike_brussels', tab_name: activeTab })
                    }
                    className={`flex items-center justify-between p-3 rounded-xl border transition-colors ${
                      isDark
                        ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300 hover:border-emerald-400'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:border-emerald-500'
                    }`}
                  >
                    <div>
                      <p className="font-bold">{t('infoBikeBrussels')}</p>
                      <p
                        className={`text-[10px] ${
                          isDark ? 'text-emerald-400/80' : 'text-emerald-700'
                        }`}
                      >
                        {t('infoBikeBrusselsSub')}
                      </p>
                    </div>
                    <ExternalLink size={14} className="text-emerald-500" />
                  </a>

                  <a
                    href="/docs"
                    onClick={(e) => {
                      setShowInfoModal(false);
                      handleTabChange('docs', '/docs', e);
                    }}
                    className={`w-full flex items-center justify-between p-3 rounded-xl border transition-colors text-left ${
                      isDark
                        ? 'bg-blue-500/10 border-blue-500/40 text-blue-300 hover:border-blue-400'
                        : 'bg-blue-50 border-blue-200 text-blue-800 hover:border-blue-500'
                    }`}
                  >
                    <div>
                      <p className="font-bold">{t('infoSwagger')}</p>
                      <p className={`text-[10px] ${isDark ? 'text-blue-400/80' : 'text-blue-700'}`}>
                        {t('infoSwaggerSub')}
                      </p>
                    </div>
                    <BookOpen size={14} className="text-blue-500" />
                  </a>

                  <a
                    href="https://data.mobility.brussels/en/info/rt_counting/"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() =>
                      trackEvent('cta_click', { cta_id: 'info_mobility_opendata', tab_name: activeTab })
                    }
                    className={`flex items-center justify-between p-3 rounded-xl border transition-colors ${
                      isDark
                        ? 'bg-slate-800/80 border-slate-700 text-slate-200 hover:border-emerald-500'
                        : 'bg-slate-100 border-slate-200 text-slate-800 hover:border-emerald-500'
                    }`}
                  >
                    <div>
                      <p className="font-bold">{t('infoMobility')}</p>
                      <p className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                        {t('infoMobilitySub')}
                      </p>
                    </div>
                    <ExternalLink size={14} className="text-emerald-500" />
                  </a>

                  <a
                    href="https://johndoe.be/lab/bbc/"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() =>
                      trackEvent('cta_click', { cta_id: 'info_ben_baudart', tab_name: activeTab })
                    }
                    className={`flex items-center justify-between p-3 rounded-xl border transition-colors ${
                      isDark
                        ? 'bg-slate-800/80 border-slate-700 text-slate-200 hover:border-emerald-500'
                        : 'bg-slate-100 border-slate-200 text-slate-800 hover:border-emerald-500'
                    }`}
                  >
                    <div>
                      <p className="font-bold">{t('infoLab')}</p>
                      <p className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                        {t('infoLabSub')}
                      </p>
                    </div>
                    <ExternalLink size={14} className="text-emerald-500" />
                  </a>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-500/20 flex justify-between items-center">
                <span className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {t('closeHint')}
                </span>
                <button
                  type="button"
                  onClick={() => setShowInfoModal(false)}
                  className="px-4 py-2 bg-emerald-500 text-white rounded-xl text-xs font-bold hover:bg-emerald-600 transition-all cursor-pointer"
                >
                  {t('closeModal')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Shareable Brussels Bike Pulse Snapshot & Open-Data Export Modal */}
      {hasOpenedShareModal && (
        <Suspense fallback={null}>
          <ShareSnapshotModal
            isOpen={showShareModal}
            onClose={() => setShowShareModal(false)}
            isDark={isDark}
            ytdTotal={dashboardMetrics.reconciledYtdTotal}
            todayTotal={dashboardMetrics.effectiveTodayCount}
            hourTotal={dashboardMetrics.effectiveHourCount}
            weather={realWeather}
            corridorReport={corridorReport}
            selectedStationId={selectedCounterId || undefined}
          />
        </Suspense>
      )}

      {/* Counter Details Modal Drawer with Direct Counter Selector */}
      {showDetailsModal && selectedCounterId && (
        <Suspense fallback={null}>
          <CounterDetails
            counterId={selectedCounterId}
            counterMeta={selectedCounterMeta}
            liveCount={bikeData?.[selectedCounterId]}
            onClose={() => {
              setShowDetailsModal(false);
              setSelectedCounterId('');
              syncDeepLinkUrl({
                tab: activeTab,
                station: '',
                compare: compareCounterId,
                lang,
              });
            }}
            onSelectCounter={(cId) => handleSelectCounter(cId, undefined, 'counter_details')}
            onCompareStation={handleCompareCounter}
            isDark={isDark}
          />
        </Suspense>
      )}

      {/* Accessible Native Privacy <dialog> */}
      <dialog
        ref={privacyDialogRef}
        aria-labelledby="fb-privacy-dialog-title"
        onClick={(e) => {
          if (e.target === privacyDialogRef.current) {
            closePrivacyDialog();
          }
        }}
        className={`m-auto w-[calc(100%-2rem)] max-w-lg rounded-3xl border p-0 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-md ${
          isDark
            ? 'bg-[#0f172a] border-white/20 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        <div className="p-6">
          <div className="flex justify-between items-center pb-4 border-b border-slate-500/20">
            <h3
              id="fb-privacy-dialog-title"
              className={`text-lg font-bold flex items-center gap-2 ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}
            >
              <Info size={18} className="text-emerald-500" /> {t('privacyTitle')}
            </h3>
            <button
              type="button"
              onClick={closePrivacyDialog}
              aria-label={t('closeModal')}
              className={`p-1 rounded-full cursor-pointer ${
                isDark
                  ? 'hover:bg-white/10 text-slate-400 hover:text-white'
                  : 'hover:bg-slate-100 text-slate-600 hover:text-slate-900'
              }`}
            >
              <X size={18} />
            </button>
          </div>

          <div className={`py-4 space-y-2.5 text-xs leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            <p>{t('privacyTelemetry')}</p>
            <p>{t('privacyAi')}</p>
            <p>{t('privacyStorage')}</p>
            <p>{t('privacyAnalytics')}</p>
          </div>

          <div className="pt-4 border-t border-slate-500/20 flex justify-between items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => {
                closePrivacyDialog();
                setShowInfoModal(true);
              }}
              className="text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {t('privacyDataSourcesLink')}
            </button>
            <button
              type="button"
              onClick={closePrivacyDialog}
              className="px-4 py-2 bg-emerald-500 text-white rounded-xl text-xs font-bold hover:bg-emerald-600 transition-all cursor-pointer"
            >
              {t('closeModal')}
            </button>
          </div>
        </div>
      </dialog>

      {/* Lean 4-Item OSS Footer */}
      <footer
        className={`border-t px-4 sm:px-8 py-2.5 md:py-0 md:h-12 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] relative z-10 ${
          isDark
            ? 'border-white/5 text-slate-400 bg-[#070a0f]'
            : 'border-slate-200 text-slate-600 bg-white/90'
        }`}
      >
        <a
          href="https://github.com/jpaquay/Brussels-Fast-Bike-Stats"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold hover:text-emerald-500 hover:underline transition-colors"
        >
          {t('footerGitHub')}
        </a>
        <span aria-hidden="true" className="opacity-40">·</span>
        <span>
          {t('footerMadeWith')}{' '}
          <a
            href="https://web3.netdev.be/"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('cta_click', { cta_id: 'footer_web3', tab_name: activeTab })}
            className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
          >
            web3.netdev.be
          </a>
        </span>
        <span aria-hidden="true" className="opacity-40">·</span>
        <button
          type="button"
          onClick={() => {
            trackEvent('cta_click', { cta_id: 'footer_privacy_modal', tab_name: activeTab });
            openPrivacyDialog();
          }}
          className="font-semibold hover:text-emerald-500 hover:underline transition-colors cursor-pointer"
        >
          {t('footerPrivacy')}
        </button>
        <span aria-hidden="true" className="opacity-40">·</span>
        <button
          type="button"
          data-nd-consent="1"
          onClick={() =>
            trackEvent('cta_click', { cta_id: 'footer_cookie_prefs', tab_name: activeTab })
          }
          className="font-semibold hover:text-emerald-500 hover:underline transition-colors cursor-pointer"
        >
          {t('footerCookies')}
        </button>
      </footer>
    </div>
    </MotionConfig>
  );
}
