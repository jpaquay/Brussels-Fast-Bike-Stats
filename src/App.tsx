import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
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
import { MapTab } from './components/MapTab';
import { AnalyticsTab } from './components/AnalyticsTab';
import { CounterDetails } from './components/CounterDetails';
import { HelpTab } from './components/HelpTab';
import { DocsTab } from './components/DocsTab';
import { RideabilityCard } from './components/RideabilityCard';
import { EcoImpactTicker } from './components/EcoImpactTicker';
import { ShareSnapshotModal } from './components/ShareSnapshotModal';
import { COUNTER_PHOTOS } from './data/counterPhotos';
import { SHORT_STATION_LABELS, VALID_COUNTERS } from './data/stations';
import { computeCorridorIntelligence } from './services/corridorIntelligence';
import type { BrusselsWeatherReport } from './services/weatherEngine';
import { useI18n } from './i18n/useI18n';
import { LANG_LABELS, SUPPORTED_LANGS, type SupportedLang } from './i18n/translations';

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
  const { lang, setLang, t, formatNumber, getMonthShort } = useI18n();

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
  const [isLoading, setIsLoading] = useState(false);
  const [bikeData, setBikeData] = useState<any>(null);
  const [bikeDataSource, setBikeDataSource] = useState<string>('live');
  const [devicesList, setDevicesList] = useState<any[]>([]);

  // Real Brussels Live Weather State
  const [realWeather, setRealWeather] = useState<BrusselsWeatherReport | null>(null);
  const [isWeatherLoading, setIsWeatherLoading] = useState<boolean>(true);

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

  const chatEndRef = useRef<HTMLDivElement>(null);

  // Sync theme class
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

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
    } catch (err) {
      console.error('Failed to fetch Brussels weather', err);
    } finally {
      setIsWeatherLoading(false);
    }
  }, []);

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
      if (data?.data) {
        setBikeData(data.data);
      }
    } catch (err) {
      console.error('Failed to fetch bike data', err);
      setBikeDataSource('fallback');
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
    setTheme(newTheme);
  };

  const handleSelectCounter = (counterId: string, meta?: any) => {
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
    setSelectedCounterId(counterId);
    setSelectedCounterMeta(foundMeta);
    setShowDetailsModal(true);
    syncDeepLinkUrl({
      tab: activeTab,
      station: counterId,
      compare: compareCounterId,
      lang,
    });
    if (typeof (window as any).ndTrack === 'function') {
      (window as any).ndTrack('station_open', { station_id: counterId });
    }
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
  };

  const handleSendMessage = async (
    e?: React.FormEvent,
    forceInput?: string,
    type: 'text' | 'high-think' | 'low-latency' = 'text',
  ) => {
    if (e) e.preventDefault();
    const text = forceInput || chatInput;
    if (!text.trim()) return;

    if (typeof (window as any).ndTrack === 'function') {
      (window as any).ndTrack('ai_ask', { chat_mode: chatMode, prompt_type: type, lang });
    }

    setChatInput('');
    setIsLoading(true);

    if (chatMode === 'image' && !forceInput) {
      setChatMode('chat');
      setChatMessages((prev) => [...prev, { role: 'user', text: `Generate image: ${text}` }]);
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
          setChatMessages((prev) => [...prev, { role: 'model', text: 'Failed to generate image.' }]);
        }
      } catch (err) {
        console.error(err);
      } finally {
        setIsLoading(false);
      }
      return;
    }

    if (chatMode === 'map' && !forceInput) {
      setChatMode('chat');
      setChatMessages((prev) => [...prev, { role: 'user', text: `Map Query: ${text}` }]);
      try {
        const res = await fetch('/api/maps-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: text, lang }),
        });
        const data = await res.json();
        const urlsText =
          data.urls && data.urls.length > 0
            ? `\n\n**Sources:**\n${data.urls.map((u: string) => `- ${u}`).join('\n')}`
            : '';
        setChatMessages((prev) => [...prev, { role: 'model', text: data.text + urlsText, type: 'map' }]);
      } catch (err) {
        console.error(err);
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
    if (chatMode !== 'image') setChatInput('A futuristic bike in Brussels...');
  };

  const handleMapsGrounding = () => {
    setChatMode((prev) => (prev === 'map' ? 'chat' : 'map'));
    if (chatMode !== 'map') setChatInput('Where is the closest bike repair shop near Grand Place?');
  };

  // Corridor & Ecological Impact Intelligence (memoized client-side rollup)
  const corridorReport = useMemo(() => computeCorridorIntelligence(bikeData), [bikeData]);

  // Dashboard reconciled totals (shared between Hero & ShareSnapshotModal)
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

    let liveTodaySum = 0;
    let liveHourSum = 0;
    if (bikeData && typeof bikeData === 'object') {
      for (const k of Object.keys(bikeData)) {
        liveTodaySum += bikeData[k]?.day_cnt || 0;
        liveHourSum += bikeData[k]?.hour_cnt || 0;
      }
    }

    const dailyPace = Math.round(REFERENCE_2026_MONTHS[curMonthIdx] / daysInCurMonth);
    const completedDaysInMonth = Math.max(0, curDay - 1);
    const hourOfDayUtc = nowUtc.getUTCHours() + nowUtc.getUTCMinutes() / 60;
    const intradayFallback = Math.round(
      dailyPace * Math.min(1, Math.max(0.15, hourOfDayUtc / 22)),
    );
    const effectiveTodayCount = liveTodaySum > 0 ? liveTodaySum : intradayFallback;
    const effectiveHourCount = liveHourSum > 0 ? liveHourSum : Math.round(effectiveTodayCount / 11);

    const completedMonthsSum = REFERENCE_2026_MONTHS.slice(0, curMonthIdx).reduce(
      (a, b) => a + b,
      0,
    );
    const reconciledYtdTotal =
      completedMonthsSum + completedDaysInMonth * dailyPace + effectiveTodayCount;

    const heroDisplayNumber = selectedCounterId
      ? bikeData?.[selectedCounterId]?.year_cnt || 148520
      : reconciledYtdTotal;
    const heroTodayNumber = selectedCounterId
      ? bikeData?.[selectedCounterId]?.day_cnt || 4235
      : effectiveTodayCount;
    const heroHourNumber = selectedCounterId
      ? bikeData?.[selectedCounterId]?.hour_cnt || 185
      : effectiveHourCount;

    return {
      curMonthIdx,
      curDay,
      reconciledYtdTotal,
      effectiveTodayCount,
      effectiveHourCount,
      heroDisplayNumber,
      heroTodayNumber,
      heroHourNumber,
    };
  }, [bikeData, selectedCounterId]);

  const isDataStale =
    isOffline ||
    bikeDataSource === 'stale-cache' ||
    bikeDataSource === 'fallback' ||
    Boolean(realWeather?.stale);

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
    <div
      className={`w-full h-full font-sans overflow-hidden flex flex-col relative transition-colors duration-300 ${bgClass}`}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-emerald-600 focus:text-white focus:text-xs focus:font-bold focus:shadow-lg"
      >
        Skip to main content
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
            onClick={() => setIsStreaming(!isStreaming)}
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
              onChange={(e) => handleSelectCounter(e.target.value)}
              className={`px-3 py-1 text-xs font-bold rounded-xl outline-none cursor-pointer border transition-all max-w-[240px] ${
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
          <nav className="flex items-center gap-1" aria-label="Main navigation">
            <a
              href="/dashboard"
              aria-current={activeTab === 'dashboard' ? 'page' : undefined}
              onClick={(e) => handleTabChange('dashboard', '/dashboard', e)}
              className={`px-2.5 py-1 rounded-full text-xs font-bold transition-all ${
                activeTab === 'dashboard'
                  ? isDark
                    ? 'bg-white/10 text-white'
                    : 'bg-slate-200 text-slate-900 shadow-sm'
                  : isDark
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {t('navDashboard')}
            </a>
            <a
              href="/map"
              aria-current={activeTab === 'hotspots' ? 'page' : undefined}
              onClick={(e) => handleTabChange('hotspots', '/map', e)}
              className={`px-2.5 py-1 rounded-full text-xs font-bold transition-all ${
                activeTab === 'hotspots'
                  ? isDark
                    ? 'bg-white/10 text-white'
                    : 'bg-slate-200 text-slate-900 shadow-sm'
                  : isDark
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {t('navMap')}
            </a>
            <a
              href="/stats"
              aria-current={activeTab === 'analytics' ? 'page' : undefined}
              onClick={(e) => handleTabChange('analytics', '/stats', e)}
              className={`px-2.5 py-1 rounded-full text-xs font-bold transition-all ${
                activeTab === 'analytics'
                  ? isDark
                    ? 'bg-white/10 text-white'
                    : 'bg-slate-200 text-slate-900 shadow-sm'
                  : isDark
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {t('navStats')}
            </a>
            <a
              href="/help"
              aria-current={activeTab === 'help' ? 'page' : undefined}
              onClick={(e) => handleTabChange('help', '/help', e)}
              className={`px-2.5 py-1 rounded-full text-xs font-bold transition-all ${
                activeTab === 'help'
                  ? isDark
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                    : 'bg-emerald-100 text-emerald-800'
                  : isDark
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {t('navHelp')}
            </a>
            <a
              href="/docs"
              aria-current={activeTab === 'docs' ? 'page' : undefined}
              onClick={(e) => handleTabChange('docs', '/docs', e)}
              className={`px-2.5 py-1 rounded-full text-xs font-bold transition-all flex items-center gap-1 ${
                activeTab === 'docs'
                  ? isDark
                    ? 'bg-blue-500/30 text-blue-400 border border-blue-500/40'
                    : 'bg-blue-100 text-blue-800'
                  : isDark
                    ? 'bg-blue-500/20 text-blue-400 hover:bg-blue-500/30'
                    : 'bg-blue-100 text-blue-700'
              }`}
            >
              <BookOpen size={13} /> {t('navDocs')}
            </a>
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
                  onClick={() => setLang(code)}
                  aria-pressed={active}
                  title={LANG_LABELS[code].native}
                  className={`px-2 py-0.5 rounded-full transition-all cursor-pointer ${
                    active
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : isDark
                        ? 'text-slate-400 hover:text-white'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {LANG_LABELS[code].short}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 pl-1.5 border-l border-slate-500/20">
            <button
              type="button"
              onClick={() => setShowShareModal(true)}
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
              onClick={() => setShowInfoModal(true)}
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
          onClick={() => setIsChatOpen(true)}
          className="fixed bottom-16 right-4 sm:top-20 sm:bottom-auto sm:right-6 z-40 px-4 py-2.5 bg-blue-600 text-white rounded-2xl font-bold text-xs flex items-center gap-2 shadow-2xl hover:bg-blue-500 transition-all border border-blue-400/40 hover:scale-105 cursor-pointer"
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
                  {isOffline ? t('staleDataOffline') : t('staleDataBanner')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  fetchBikeData();
                  fetchLiveBrusselsWeather();
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-bold text-[11px] flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RefreshCw size={12} /> {t('staleDataRetry')}
              </button>
            </div>
          )}

          {/* DYNAMIC TAB CONTENT */}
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
                        className={`text-4xl sm:text-5xl font-black tracking-tighter ${
                          isDark ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        {formatNumber(dashboardMetrics.heroDisplayNumber)}
                      </h1>
                      <div className="flex items-center gap-2 mt-2.5 flex-wrap">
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
                          {t('todayLive', { count: formatNumber(dashboardMetrics.heroTodayNumber) })}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                          {t('pastHour', { count: formatNumber(dashboardMetrics.heroHourNumber) })}
                        </span>
                        <span
                          className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
                        >
                          {t('fullYearProj')} <strong>13.51M</strong> {t('yoyGrowth')}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowShareModal(true)}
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
                      onChange={(e) => handleSelectCounter(e.target.value)}
                      className={`w-full px-3 py-2 text-xs font-bold rounded-xl outline-none border ${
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
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold">
                          {primaryCompareId}:{' '}
                          {formatNumber(bikeData?.[primaryCompareId]?.day_cnt ?? 0)}
                        </span>
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded-lg bg-blue-500/15 text-blue-600 dark:text-blue-400 font-bold">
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
                  onRefresh={fetchLiveBrusselsWeather}
                  isDark={isDark}
                />
              </div>

              {/* ROW 2: LIVE ECOLOGICAL IMPACT & CORRIDOR PULSE TICKER */}
              <EcoImpactTicker
                report={corridorReport}
                isDark={isDark}
                onSelectStation={(stationId) => handleSelectCounter(stationId)}
                onOpenShare={() => setShowShareModal(true)}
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
                    onClick={(e) => handleTabChange('hotspots', '/map', e)}
                    className="text-xs font-bold text-emerald-600 dark:text-emerald-500 hover:underline flex items-center gap-1"
                  >
                    {t('viewComparativeMap')} &rarr;
                  </a>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {[
                    {
                      cId: 'CB1142',
                      name: 'Rue de la Loi, 1000',
                      count: bikeData?.['CB1142']?.day_cnt ?? 5210,
                      badge: `🥇 ${t('rank1')}`,
                      speed: '19.2 km/h',
                    },
                    {
                      cId: 'CB1101',
                      name: 'Avenue des Arts, 1000',
                      count: bikeData?.['CB1101']?.day_cnt ?? 4890,
                      badge: `🥈 ${t('rank2')}`,
                      speed: '18.4 km/h',
                    },
                    {
                      cId: 'CJM90',
                      name: 'Quai Charbonnages, 1080',
                      count: bikeData?.['CJM90']?.day_cnt ?? 4780,
                      badge: `🥉 ${t('rank3')}`,
                      speed: '18.6 km/h',
                    },
                  ].map((item) => {
                    const pInfo = COUNTER_PHOTOS[item.cId];
                    return (
                      <div
                        key={item.cId}
                        role="button"
                        tabIndex={0}
                        aria-label={`${item.cId} ${item.name}`}
                        onClick={() => handleSelectCounter(item.cId)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectCounter(item.cId);
                          }
                        }}
                        className={`rounded-2xl overflow-hidden border cursor-pointer group transition-all ${
                          isDark
                            ? 'border-white/10 bg-white/5 hover:border-emerald-500'
                            : 'border-slate-200 bg-slate-50 hover:border-emerald-500 shadow-sm'
                        }`}
                      >
                        <div className="h-28 w-full relative overflow-hidden bg-slate-800">
                          <img
                            src={pInfo?.photo || `/images/counters/${item.cId}.webp`}
                            alt={item.cId}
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
                            <span className="text-sm font-black text-blue-600 dark:text-blue-500">
                              {formatNumber(item.count)} {t('bikesUnit')}
                            </span>
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                              <Gauge size={10} /> {item.speed}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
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

                    return (
                      <div
                        key={cId}
                        role="button"
                        tabIndex={0}
                        aria-label={shortLabel}
                        onClick={() => handleSelectCounter(cId, dev)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectCounter(cId, dev);
                          }
                        }}
                        className={`rounded-2xl border overflow-hidden cursor-pointer group transition-all ${
                          isSel
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : isComparing
                              ? 'border-blue-500 bg-blue-500/10'
                              : isDark
                                ? 'border-white/10 bg-white/5 hover:border-emerald-500/50'
                                : 'border-slate-200 bg-slate-50 hover:border-emerald-500/50 shadow-sm'
                        }`}
                      >
                        <div className="h-28 w-full relative overflow-hidden bg-slate-800">
                          <img
                            src={pInfo?.photo || `/images/counters/${cId}.webp`}
                            alt={cId}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                            onError={(e: any) => {
                              e.target.src = `/images/counters/${cId}.jpg`;
                            }}
                          />
                          <div className="absolute top-2 right-2 px-2 py-0.5 bg-black/70 backdrop-blur-md rounded-md text-[10px] font-bold text-white">
                            {pInfo?.district || 'Brussels'}
                          </div>
                        </div>

                        <div className="p-3">
                          <div className="flex justify-between items-center gap-2">
                            <span className="text-[10px] font-mono font-bold text-emerald-600 dark:text-emerald-500">
                              {cId}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {dayCnt !== undefined && (
                                <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 bg-blue-500/10 px-1.5 py-0.5 rounded">
                                  {t('todayCount', { count: formatNumber(dayCnt) })}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleCompareCounter(cId);
                                }}
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded border transition-colors cursor-pointer ${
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
                          </div>
                          <h4 className="text-xs font-bold mt-0.5 truncate">{shortLabel}</h4>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1">
                            <MapPin size={10} className="text-emerald-500" /> {t('inspectHistory')}
                          </p>
                        </div>
                      </div>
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
              onSelectCounter={(cId, meta) => handleSelectCounter(cId, meta)}
            />
          )}
          {activeTab === 'help' && <HelpTab isDark={isDark} cardBgClass={cardBgClass} />}
          {activeTab === 'docs' && <DocsTab isDark={isDark} cardBgClass={cardBgClass} />}
        </section>
      </main>

      {/* Gracq AI Agent Fixed Slide-Over Drawer Panel */}
      <aside
        role="dialog"
        aria-modal={isChatOpen}
        aria-label={t('gracqAssistant')}
        aria-hidden={!isChatOpen}
        className={`fixed top-0 right-0 h-full w-full sm:w-[420px] z-50 shadow-2xl transition-transform duration-300 ease-out transform ${
          isChatOpen ? 'translate-x-0 visible' : 'translate-x-full invisible pointer-events-none'
        }`}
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
                        ? goAwayNotice || 'Reconnecting voice...'
                        : isSpeaking
                          ? 'Gracq speaking...'
                          : isRecording
                            ? `Listening (${captureMode === 'worklet' ? 'AudioWorklet' : 'PCM'})`
                            : 'Voice 2.0 connected'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {isSpeaking && (
                    <button
                      type="button"
                      onClick={stopAllPlayback}
                      className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 font-bold text-[10px] cursor-pointer"
                    >
                      Mute
                    </button>
                  )}
                  {isConnected && (
                    <button
                      type="button"
                      onClick={disconnect}
                      className="px-2 py-0.5 rounded bg-slate-500/20 hover:bg-slate-500/30 font-bold text-[10px] cursor-pointer"
                    >
                      Disconnect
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
              <div
                key={i}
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
                    <img src={msg.text} alt="Generated" className="rounded-lg max-w-full" />
                  ) : (
                    <div className="markdown-body text-sm">
                      <ReactMarkdown>{msg.text}</ReactMarkdown>
                    </div>
                  )}
                </div>
              </div>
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
                className={`flex-1 pl-4 pr-10 py-2.5 rounded-xl text-sm outline-none transition-all ${
                  isDark
                    ? 'bg-white/5 focus:bg-white/10 text-white placeholder:text-slate-500'
                    : 'bg-white border border-slate-300 focus:border-blue-500 text-slate-900 placeholder:text-slate-400 shadow-sm'
                }`}
              />

              {isConnected ? (
                <button
                  type="button"
                  onClick={isRecording ? stopRecording : startRecording}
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
                  onClick={connect}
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
                aria-label="Send"
                className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center hover:bg-blue-500 disabled:opacity-50 disabled:hover:bg-blue-600 transition-colors shrink-0 shadow-sm cursor-pointer"
              >
                <Send size={16} />
              </button>
            </form>
          </div>
        </div>
      </aside>

      {/* Info & Data Sources Modal (ARIA + Escape + Backdrop Handler) */}
      {showInfoModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="info-modal-title"
          className="fixed inset-0 bg-black/70 backdrop-blur-md z-50 flex items-center justify-center p-4 cursor-pointer"
          onClick={() => setShowInfoModal(false)}
        >
          <div
            className={`w-full max-w-lg p-6 rounded-3xl border shadow-2xl transition-all cursor-default ${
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
                  rel="noreferrer"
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
                  rel="noreferrer"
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
                  rel="noreferrer"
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
          </div>
        </div>
      )}

      {/* Shareable Brussels Bike Pulse Snapshot & Open-Data Export Modal */}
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

      {/* Counter Details Modal Drawer with Direct Counter Selector */}
      {showDetailsModal && selectedCounterId && (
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
          onSelectCounter={(cId) => handleSelectCounter(cId)}
          isDark={isDark}
        />
      )}

      {/* Responsive Footer Bar */}
      <footer
        className={`border-t px-4 sm:px-8 py-2.5 md:py-0 md:h-12 grid grid-cols-1 md:grid-cols-12 gap-1.5 md:gap-0 items-center text-[10px] uppercase tracking-widest relative z-10 ${
          isDark
            ? 'border-white/5 text-slate-500 bg-[#070a0f]'
            : 'border-slate-200 text-slate-500 bg-white/90'
        }`}
      >
        {/* Left Aligned Section */}
        <div className="md:col-span-3 flex gap-4 items-center justify-center md:justify-start">
          <span>BBBC // bigbbc.firebaseapp.com</span>
          <span className="text-emerald-600 dark:text-emerald-500 flex items-center gap-1.5 font-bold">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isStreaming ? 'bg-emerald-500 animate-pulse' : 'bg-slate-500'
              }`}
            />
            {isStreaming ? t('footerLive') : t('footerStreamOff')}
          </span>
        </div>

        {/* Center Aligned Section */}
        <div className="md:col-span-6 text-center font-bold">
          <span className={isDark ? 'text-slate-300' : 'text-slate-700'}>
            {t('footerBuiltBy')} ⚡
            <a
              href="https://web3.netdev.be/"
              target="_self"
              className="text-amber-500 dark:text-amber-400 hover:underline font-bold"
            >
              web3.netdev.be
            </a>
            ⚡
          </span>
        </div>

        {/* Right Aligned Section */}
        <div className="md:col-span-3 flex gap-3 items-center justify-center md:justify-end">
          <a
            href="/docs"
            onClick={(e) => handleTabChange('docs', '/docs', e)}
            className="text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 font-bold"
          >
            <BookOpen size={12} /> {t('navDocs')}
          </a>
          <button
            type="button"
            onClick={() => setShowInfoModal(true)}
            className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <Info size={12} /> {t('footerInfo')}
          </button>
          <span className="text-slate-400 hidden sm:inline">|</span>
          <span className={`font-bold hidden sm:inline ${isDark ? 'text-white' : 'text-slate-900'}`}>
            {t('footerDeployedTo')}{' '}
            <a
              href="https://console.firebase.google.com/"
              target="_blank"
              rel="noreferrer"
              className="text-amber-600 dark:text-amber-400 hover:underline font-bold"
            >
              FIREBASE
            </a>{' '}
            {t('footerAnd')}{' '}
            <a
              href="https://console.cloud.google.com/"
              target="_blank"
              rel="noreferrer"
              className="text-blue-600 dark:text-blue-400 hover:underline font-bold"
            >
              CLOUD RUN
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}
