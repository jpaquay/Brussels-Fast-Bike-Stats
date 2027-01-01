import type { CorridorId, SurgeStatus } from '../types';

export type SupportedLang = 'en' | 'fr' | 'nl';

function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    const nested = (value as Record<string, unknown>)[key];
    if (nested && typeof nested === 'object' && !Object.isFrozen(nested)) {
      deepFreeze(nested);
    }
  }
  return value;
}

export const SUPPORTED_LANGS: readonly SupportedLang[] = Object.freeze(['en', 'fr', 'nl'] as const);
export const DEFAULT_LANG: SupportedLang = 'en';
export const LANG_STORAGE_KEY = 'fb-bxl-lang';

export const LANG_LOCALES: Record<SupportedLang, string> = Object.freeze({
  en: 'en-GB',
  fr: 'fr-BE',
  nl: 'nl-BE',
});

export const LANG_LABELS: Record<SupportedLang, { short: string; native: string }> = deepFreeze({
  en: { short: 'EN', native: 'English' },
  fr: { short: 'FR', native: 'Français' },
  nl: { short: 'NL', native: 'Nederlands' },
});

export const MONTH_LABELS: Record<SupportedLang, readonly string[]> = deepFreeze({
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  fr: ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'],
  nl: ['Jan', 'Feb', 'Mrt', 'Apr', 'Mei', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dec'],
});

export const MONTH_FULL_LABELS: Record<SupportedLang, readonly string[]> = deepFreeze({
  en: [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
  fr: [
    'Janvier',
    'Février',
    'Mars',
    'Avril',
    'Mai',
    'Juin',
    'Juillet',
    'Août',
    'Septembre',
    'Octobre',
    'Novembre',
    'Décembre',
  ],
  nl: [
    'Januari',
    'Februari',
    'Maart',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Augustus',
    'September',
    'Oktober',
    'November',
    'December',
  ],
});

export const DAY_SHORT_LABELS: Record<SupportedLang, Record<string, string>> = {
  en: { Mon: 'Mon', Tue: 'Tue', Wed: 'Wed', Thu: 'Thu', Fri: 'Fri', Sat: 'Sat', Sun: 'Sun' },
  fr: { Mon: 'Lun', Tue: 'Mar', Wed: 'Mer', Thu: 'Jeu', Fri: 'Ven', Sat: 'Sam', Sun: 'Dim' },
  nl: { Mon: 'Ma', Tue: 'Di', Wed: 'Wo', Thu: 'Do', Fri: 'Vr', Sat: 'Za', Sun: 'Zo' },
};

export const CORRIDOR_NAMES: Record<SupportedLang, Record<CorridorId, string>> = {
  en: {
    'eu-quarter': 'European Quarter',
    'canal-axis': 'Canal Axis',
    pentagon: 'Pentagon & Inner Ring',
    'sonian-forest': 'Sonian Forest & South Greenbelt',
    'ixelles-ulb': 'Ixelles & ULB / VUB',
    'woluwe-east': 'Woluwe & East',
  },
  fr: {
    'eu-quarter': 'Quartier Européen',
    'canal-axis': 'Axe du Canal',
    pentagon: 'Pentagone & Petite Ceinture',
    'sonian-forest': 'Forêt de Soignes & Ceinture Sud',
    'ixelles-ulb': 'Ixelles & ULB / VUB',
    'woluwe-east': 'Woluwe & Est',
  },
  nl: {
    'eu-quarter': 'Europese Wijk',
    'canal-axis': 'Kanaal-as',
    pentagon: 'Vijfhoek & Kleine Ring',
    'sonian-forest': 'Zoniënwoud & Zuidelijke Gordel',
    'ixelles-ulb': 'Elsene & ULB / VUB',
    'woluwe-east': 'Sint-Lambrechts-Woluwe & Oost',
  },
};

export const COMMUNE_NAMES: Record<SupportedLang, Record<string, string>> = {
  en: {
    Brussels: 'Brussels',
    'Brussels-City': 'Brussels-City',
    Anderlecht: 'Anderlecht',
    Laeken: 'Laeken',
    Ixelles: 'Ixelles',
    Etterbeek: 'Etterbeek',
    Evere: 'Evere',
    Jette: 'Jette',
    'Molenbeek-Saint-Jean': 'Molenbeek-Saint-Jean',
    'Woluwe-Saint-Lambert': 'Woluwe-Saint-Lambert',
    Auderghem: 'Auderghem',
    Forest: 'Forest',
  },
  fr: {
    Brussels: 'Bruxelles',
    'Brussels-City': 'Bruxelles-Ville',
    Anderlecht: 'Anderlecht',
    Laeken: 'Laeken',
    Ixelles: 'Ixelles',
    Etterbeek: 'Etterbeek',
    Evere: 'Evere',
    Jette: 'Jette',
    'Molenbeek-Saint-Jean': 'Molenbeek-Saint-Jean',
    'Woluwe-Saint-Lambert': 'Woluwe-Saint-Lambert',
    Auderghem: 'Auderghem',
    Forest: 'Forest',
  },
  nl: {
    Brussels: 'Brussel',
    'Brussels-City': 'Brussel-Stad',
    Anderlecht: 'Anderlecht',
    Laeken: 'Laken',
    Ixelles: 'Elsene',
    Etterbeek: 'Etterbeek',
    Evere: 'Evere',
    Jette: 'Jette',
    'Molenbeek-Saint-Jean': 'Sint-Jans-Molenbeek',
    'Woluwe-Saint-Lambert': 'Sint-Lambrechts-Woluwe',
    Auderghem: 'Oudergem',
    Forest: 'Vorst',
  },
};

export const WEATHER_CONDITION_LABELS: Record<SupportedLang, Record<string, string>> = {
  en: {
    'Thunderstorm Warning': 'Thunderstorm Warning',
    'Snow / Icy Tracks': 'Snow / Icy Tracks',
    'Rainy / Wet Tracks': 'Rainy / Wet Tracks',
    'Strong Crosswinds': 'Strong Crosswinds',
    'Extreme Heatwave (>37°C)': 'Extreme Heatwave (>37°C)',
    'Hot & Clear Sky': 'Hot & Clear Sky',
    'Chilly & Dry': 'Chilly & Dry',
    'Sunny & Excellent': 'Sunny & Excellent',
    'Sunny & Clear': 'Sunny & Clear',
    'Partly Cloudy': 'Partly Cloudy',
    Overcast: 'Overcast',
    'Breezy & Overcast': 'Breezy & Overcast',
    Breezy: 'Breezy',
    'Chilly & Overcast': 'Chilly & Overcast',
    'Foggy / Low Visibility': 'Foggy / Low Visibility',
    'Light Rain / Drizzle': 'Light Rain / Drizzle',
    'Clear Night': 'Clear Night',
    'Offline Seasonal Estimate': 'Offline Seasonal Estimate',
  },
  fr: {
    'Thunderstorm Warning': 'Alerte orage',
    'Snow / Icy Tracks': 'Neige / Pistes verglacées',
    'Rainy / Wet Tracks': 'Pluie / Chaussée humide',
    'Strong Crosswinds': 'Forts vents latéraux',
    'Extreme Heatwave (>37°C)': 'Canicule extrême (>37°C)',
    'Hot & Clear Sky': 'Chaud & Ciel dégagé',
    'Chilly & Dry': 'Frais & Sec',
    'Sunny & Excellent': 'Ensoleillé & Idéal',
    'Sunny & Clear': 'Ensoleillé & Dégagé',
    'Partly Cloudy': 'Partiellement nuageux',
    Overcast: 'Couvert',
    'Breezy & Overcast': 'Venteux & Couvert',
    Breezy: 'Venteux',
    'Chilly & Overcast': 'Frais & Couvert',
    'Foggy / Low Visibility': 'Brouillard / Visibilité réduite',
    'Light Rain / Drizzle': 'Pluie fine / Bruine',
    'Clear Night': 'Nuit claire',
    'Offline Seasonal Estimate': 'Estimation saisonnière hors ligne',
  },
  nl: {
    'Thunderstorm Warning': 'Onweerswaarschuwing',
    'Snow / Icy Tracks': 'Sneeuw / Gladde fietspaden',
    'Rainy / Wet Tracks': 'Regen / Nat wegdek',
    'Strong Crosswinds': 'Sterke zijwind',
    'Extreme Heatwave (>37°C)': 'Extreme hittegolf (>37°C)',
    'Hot & Clear Sky': 'Warm & Helder',
    'Chilly & Dry': 'Fris & Droog',
    'Sunny & Excellent': 'Zonnig & Uitstekend',
    'Sunny & Clear': 'Zonnig & Helder',
    'Partly Cloudy': 'Gedeeltelijk bewolkt',
    Overcast: 'Bewolkt',
    'Breezy & Overcast': 'Winderig & Bewolkt',
    Breezy: 'Winderig',
    'Chilly & Overcast': 'Fris & Bewolkt',
    'Foggy / Low Visibility': 'Mist / Beperkt zicht',
    'Light Rain / Drizzle': 'Lichte regen / Motregen',
    'Clear Night': 'Heldere nacht',
    'Offline Seasonal Estimate': 'Offline seizoensschatting',
  },
};

const EN_TRANSLATIONS = {
  // Header & Navigation
  appTitle: 'Brussels Big Bike Counter',
  skipToMainContent: 'Skip to main content',
  mainNavAria: 'Main navigation',
  navDashboard: 'Dashboard',
  navMap: 'Map',
  navStats: 'Stats',
  navHelp: 'Help',
  navDocs: '/docs',
  streamOn: 'STREAM ON',
  streamOff: 'STREAM OFF',
  streamOnTooltip: 'Real-time 10s streaming active. Click to pause.',
  streamOffTooltip: 'Streaming paused (default). Click to enable real-time 10s stream.',
  allCounters: 'All Brussels Counters ({count})',
  dataSourcesTitle: 'Data Sources & Links',
  lightMode: 'Light Mode',
  darkMode: 'Dark Mode',
  languageLabel: 'Language',
  gracqAssistant: 'Gracq AI Assistant',
  sharePulse: 'Share Pulse',

  // Stale / Offline Banner
  staleDataBanner: 'Showing cached or fallback telemetry while live upstream feeds refresh.',
  staleBikeBanner: 'Brussels Mobility live counter feed is currently unreachable — displaying cached or unavailable telemetry.',
  staleWeatherBanner: 'Open-Meteo weather is showing a cached or offline estimate — Brussels cycling counters remain live.',
  staleDataOffline: 'You appear to be offline — displaying cached Brussels cycling telemetry.',
  staleDataRetry: 'Retry Live Sync',

  // Hero & Dashboard
  totalFlowLabel: 'Brussels Total Flow • 2026 YTD Model + Live Today (Jan–{month} {day})',
  counterActiveLabel: 'Counter {id} Active (2026 YTD)',
  liveStreamActive: 'Live 10s Stream Active',
  liveStreamOff: 'Live Stream Off',
  todayLive: 'Today Live: +{count} bikes',
  todayUnavailable: 'Today: unavailable',
  pastHour: 'Past Hour: +{count}/h',
  heroProvenance: 'Source: Brussels Mobility API ({source}) · As of {time} · YTD combines 2026 monthly baseline + live today',
  weatherLoading: 'Loading live Brussels weather from Open-Meteo…',
  weatherUnavailable: 'Open-Meteo live weather temporarily unavailable',
  weatherProvenance: 'Source: Open-Meteo · As of {time}',
  weatherFallbackProvenance: 'Simulated offline seasonal estimate — Open-Meteo unreachable',
  ecoLoading: 'Loading live Brussels Mobility counter feed…',
  ecoUnavailable: 'Unavailable — live Brussels Mobility counter feed unreachable',
  ecoProvenance: 'Source: Brussels Mobility API ({source}) · As of {time}',
  ecoMethodologyNote: 'Modeled at 4.2 km/trip · 171 g CO₂/km',
  stationAltSuffix: '{label} cycling counter station',
  fullYearProj: 'Full-Year Proj:',
  yoyGrowth: '(+0.5% YoY)',
  inspectDetails: 'Inspect Details',
  cyclingIndex: 'Cycling Index',
  busiestCorridors: "Brussels Busiest Bike Corridors (Today's Leaderboard)",
  viewComparativeMap: 'View Comparative Map',
  allStations: 'All Brussels Bike Counter Stations ({count})',
  inspectHistory: 'Inspect History & Google Maps',
  todayCount: '{count} today',
  bikesUnit: 'bikes',
  rank1: '1st Place',
  rank2: '2nd Place',
  rank3: '3rd Place',
  compareLabel: 'Compare',
  comparingBanner: 'Comparing {primary} vs {secondary}',
  clearCompare: 'Clear',
  deltaVsBaseline: 'vs baseline',
  heroTargetProgress: '2026 Season Target (13.51M)',
  heroLeadingCorridor: 'Leading Corridor Today',
  heroActiveNetwork: 'Active Network',
  heroYtdDailyAvg: '2026 YTD avg: {count}/day',

  // RideabilityCard
  cityBrussels: 'Brussels',
  rideabilityBadge: 'Brussels Smart Rideability',
  rideabilityScoreLabel: 'Rideability',
  tierOptimal: 'Optimal',
  tierGood: 'Good',
  tierBreezyDamp: 'Breezy / Damp',
  tierChallenging: 'Challenging',
  bestRideWindow: 'Best 2-Hour Window (Next 24h)',
  tomorrowPrefix: 'Tomorrow',
  noRideWindow: 'Hourly window forecast unavailable',
  rainChance: 'rain',
  gustsLabel: 'gusts',
  windLabel: 'Wind',
  humidityLabel: 'Humidity',
  flowImpact: 'Flow Impact',
  hourlyForecastTitle: '24h Rain % & Wind Gusts',
  gearTipsTitle: 'Cyclist Gear Tips',
  refreshWeather: 'Refresh Live Weather',
  sourceLive: 'Live',
  sourceCache: 'Cached',
  sourceStale: 'Stale Cache',
  sourceFallback: 'Offline Fallback',
  sourceUnavailable: 'Unavailable',

  // EcoImpactTicker
  ecoTitle: 'Brussels Live Ecological Impact & Corridor Pulse',
  ecoSubtitle: 'Today across {active}/{total} active totems',
  kmCycledLabel: 'Estimated km Cycled',
  co2AvoidedLabel: 'CO₂ Avoided',
  carTripsDisplacedLabel: 'Car Commutes Displaced',
  surgingCorridorsLabel: 'Corridor Momentum',
  surgeBadge: 'SURGE',
  elevatedBadge: 'ELEVATED',
  normalBadge: 'STEADY',
  quietBadge: 'QUIET',
  shareCardCta: 'Share Impact Card',

  // ShareSnapshotModal
  shareModalTitle: 'Brussels Bike Pulse Snapshot',
  shareModalSubtitle: 'Download a shareable Pulse Card or export open cycling telemetry (CC-BY-SA-4.0).',
  downloadPng: 'Download PNG Card',
  copySummary: 'Copy Summary & Link',
  copied: 'Copied!',
  shareNative: 'Share',
  openDataExportTitle: 'Open-Data Export',
  exportCsv: 'Download CSV (RFC-4180)',
  exportJson: 'Download JSON',
  apiCsvLink: 'Live API CSV',
  closeModal: 'Close',
  closeHint: 'Press Esc or click outside to close',
  snapshotYtd: '2026 YTD PASSAGES',
  snapshotToday: 'TODAY LIVE',
  snapshotRideability: 'RIDEABILITY SCORE',
  snapshotCo2: 'CO₂ AVOIDED TODAY',
  snapshotKm: 'KM CYCLED TODAY',
  snapshotCars: 'CAR TRIPS DISPLACED',
  snapshotTopCorridor: 'LEADING CORRIDOR',
  snapshotRegionLabel: '{date} • Brussels Region',
  snapshotStationPrefix: 'Station: {id}',

  // Gracq AI & Voice 2.0 Drawer
  gracqSubtitle: 'Gemini Flash (Low Thinking • Surge-Shielded)',
  gracqWelcome:
    'Hello! Connected to Brussels Mobility Live API, Open-Meteo Weather, and Gemini Flash. Ask me anything about bike counts or route analytics!',
  gracqPlaceholderChat: 'Ask Gracq...',
  gracqPlaceholderImage: 'Describe image to generate...',
  gracqPlaceholderMap: 'Ask about a location...',
  gracqSampleImagePrompt: 'A futuristic bike in Brussels...',
  gracqSampleMapPrompt: 'Where is the closest bike repair shop near Grand Place?',
  gracqImagePromptPrefix: 'Generate image: {prompt}',
  gracqImageFailed: 'Failed to generate image.',
  gracqGeneratedImageAlt: 'Generated',
  gracqMapQueryPrefix: 'Map Query: {prompt}',
  gracqMapSourcesHeading: 'Sources:',
  gracqThinking: 'Thinking...',
  gracqError: 'Error connecting to Gracq.',
  gracqSendAria: 'Send',
  mapsGrounding: 'Maps Grounding',
  generateImage: 'Generate Image',
  closePanel: 'Close Panel',
  connectVoice: 'Connect Voice',
  speakToGracq: 'Speak to Gracq',
  stopRecording: 'Stop Recording',
  voiceReconnecting: 'Reconnecting voice...',
  voiceSpeaking: 'Gracq speaking...',
  voiceListeningWorklet: 'Listening (AudioWorklet)',
  voiceListeningPcm: 'Listening (PCM)',
  voiceConnected: 'Voice 2.0 connected',
  voiceMuteBtn: 'Mute',
  voiceDisconnectBtn: 'Disconnect',

  // Info Modal & Footer
  infoModalTitle: 'Data Sources & API Links',
  infoModalDesc:
    'Brussels Big Bike Counter provides real-time traffic statistics and comparative analysis using official open data sources.',
  infoBikeBrussels: 'Bike Brussels Official Portal (bike.brussels)',
  infoBikeBrusselsSub: 'Official Brussels Cycling Infrastructure & Regional Strategy',
  infoSwagger: 'Interactive Swagger API Documentation (/docs)',
  infoSwaggerSub: 'Full OpenAPI 3.0 specs for original Mobility API & proxy routes',
  infoMobility: 'Brussels Mobility Open Data',
  infoMobilitySub: 'Official real-time bicycle counting API',
  infoLab: 'Brussels Bike Counters (Lab)',
  infoLabSub: 'Original project design by @benbaudart',
  footerLive: 'Live (10s)',
  footerStreamOff: 'Stream Off',
  footerGitHub: 'GitHub',
  footerMadeWith: 'Made with ❤️ by',
  footerPrivacy: 'Privacy',
  footerCookies: 'Cookies',
  privacyTitle: 'Privacy & Open-Data Notice',
  privacyTelemetry:
    'Live counter readings and weather forecasts are fetched from Brussels Mobility Open Data and Open-Meteo without requiring an account or sign-in.',
  privacyAi:
    'Optional Gracq AI and Voice queries are proxied statelessly to Gemini via Cloud Run; no user accounts or conversation profiles are stored.',
  privacyStorage:
    'Only your selected interface language (fb-bxl-lang) is stored locally in your browser.',
  privacyAnalytics:
    'Optional privacy-first GA4 analytics (nd-analytics.js) runs with zero ads and zero cross-site tracking, and can be accepted or declined anytime via Cookies.',
  privacyDataSourcesLink: 'Open Data Sources & API Links',
  footerBuiltBy: 'Built with ❤️ by the Agentic Platform Team at',
  footerCookiePrefs: 'Cookie Preferences',
  footerInfo: 'Info',
  footerDeployedTo: 'DEPLOYED TO',
  footerAnd: 'AND',

  // MapTab
  mapTitle: 'Corridor Map 2.0',
  mapStationsCount: '{visible}/{total} Stations',
  mapSubtitle: 'Proportional flow intensity markers with surge halos • Click any totem to inspect or duel',
  mapFlowMetricAria: 'Flow intensity metric',
  mapMetricHour: 'Past Hour',
  mapMetricToday: 'Today',
  mapMetricYtd: 'YTD',
  mapStationDuel: 'Station Duel',
  mapCompareMonths: 'Compare Months',
  mapPrimaryMonthAria: 'Primary month',
  mapCompareMonthAria: 'Comparison month',
  mapVsLabel: 'vs',
  mapLayerAria: 'Map layer selector',
  mapLayerGoogleStreets: 'Google Maps',
  mapLayerGoogleSatellite: 'Satellite',
  mapLayerOsm: 'OpenStreetMap',
  mapSearchPlaceholder: 'Search station ID, street, postal code, commune...',
  mapSearchAria: 'Search Brussels bike stations',
  mapClearSearchAria: 'Clear station search',
  mapCommunesBtn: 'Communes',
  mapResetFilters: 'Reset filters',
  mapEmptyTitle: 'No matching stations',
  mapEmptyDesc: 'Try a different search term, corridor, or commune filter.',
  mapFilterCorridorAria: 'Filter by corridor',
  mapAllCorridors: 'All Corridors ({count})',
  mapFilterCommuneAria: 'Filter by commune',
  mapAllCommunes: 'All Communes',
  mapPopupDelta: 'Delta:',
  mapPopupHour: 'Hour',
  mapPopupToday: 'Today',
  mapPopupYtd: 'YTD',
  mapPopupAvgSpeed: 'Avg speed:',
  mapPopupInspect: 'Inspect',
  mapPopupDuel: 'Duel',
  mapLegendIntensity: 'Intensity ({metric}):',
  mapLegendSurge: 'Surge halo (≥+25%)',
  mapLegendElevated: 'Elevated (≥+10%)',
  mapLegendNormal: 'Normal flow',
  mapLegendQuiet: 'Quiet (≤-20%)',
  mapLegendScaleNote: 'Marker size & halo radius scale proportionally to live flow',
  mapTileFallbackNotice: 'Map tile provider unavailable — automatically switched to {provider}.',
  mapDismissNotice: 'Dismiss',

  // StationDuelModal
  duelTitle: 'Head-to-Head Station Duel',
  duelSubtitle: 'Live flow delta, 30-day historical overlay, and speed & peak-hour showdown',
  duelCopiedLink: 'Copied ?compare link!',
  duelShareLink: 'Share ?compare={pair}',
  duelCloseAria: 'Close station duel modal',
  duelStationALabel: 'Station A (Emerald)',
  duelStationBLabel: 'Station B (Blue)',
  duelSelectStationAAria: 'Select Station A',
  duelSelectStationBAria: 'Select Station B',
  duelSwapAria: 'Swap Station A and Station B',
  duelSwapTitle: 'Swap stations',
  duelTodayFlow: "Today's Traffic",
  duelPastHourFlow: 'Past Hour Flow',
  duelYtdCumulative: 'YTD Cumulative',
  duelBikesPerHourUnit: 'bikes/h',
  duelLiveDelta: 'Live Delta (A − B)',
  duelCombinedShare: '{id}: {pct}% of combined daily flow',
  duelHistoryTitle: '30-Day Dual Historical Overlay',
  duelPerDaySuffix: '/d',
  duelLoadingHistory: 'Loading 30-day comparative telemetry for {stationA} vs {stationB}...',
  duelSpeedShowdown: 'Speed Showdown',
  duelPeakHourShowdown: 'Peak-Hour Showdown',
  duelPeakDayBaseline: 'Peak-Day Baseline',
  duelTie: 'Tie',
  duelWinner: 'Winner: {id}',
  duelInspectStation: 'Inspect {id}',
  duelPerHourUnit: '/h',

  // AnalyticsTab
  analyticsBadge: 'Interactive Analytics Explorer',
  analyticsVerifiedAsOf: 'Verified Official Totals • As of {date}',
  analyticsMainTitle: 'Brussels Multi-Year Cycling Growth & Aggregated Statistics',
  analyticsMainSubtitle:
    "Historical cumulative biker progression (2018-2026) — every year's 12 monthly totals sum 100% identically to its annual total",
  analyticsYtdLabel: '2026 YTD ({range})',
  analyticsYtdBreakdown: 'Reconciled monthly actuals + live month-to-date',
  analyticsProjTitle: '2026 Full-Year Projection',
  analyticsProjSub: '+0.5% vs 2025 All-Time Record (13.45M)',
  analyticsCompareYears: 'Compare Years:',
  analyticsCurrentYearTag: '(Current)',
  analyticsExportCsv: 'Export 2019–2026 CSV',
  analyticsExportedCsv: 'Exported 2019–2026 CSV',
  analyticsLiveCountersCsv: 'Live Counters CSV',
  analyticsAnnualTotalRow: 'Annual Total',
  analyticsPanel1Title: 'Aggregated Station Statistics (Dotted Bubble View)',
  analyticsPanel1Subtitle: 'Comparative monthly volume dots across years 2019 - 2026 ({range} 2026 live-reconciled)',
  analyticsUpcomingMonth: 'Upcoming Month',
  analyticsMtdTooltip: '{count} bikes (MTD • Full {month} Pace: {pace})',
  analyticsPanel2Title: 'Monthly Biker Volume Comparison (Per Month)',
  analyticsPanel2Subtitle: 'Aggregated bike counts per month across years 2019 to 2026 (Jan–Aug completed + Sep MTD)',
  analyticsPanel3Title: 'Annual Totals (Per Year)',
  analyticsPanel3Subtitle: 'Total counts by year (2018 - 2026 YTD + Full-Year Projection)',
  analyticsRecordedTotalYtd: 'Recorded Total / YTD',
  analyticsProjectedRemaining: 'Projected Remaining (Sep–Dec)',
  analyticsRecord2025: '2025 Record:',
  analyticsProjShort: 'Proj:',
  analyticsPanel4Title: 'Corridor Share Breakdown',
  analyticsPanel4Subtitle: "Regional cycling share across Brussels' 6 primary commuting corridors ({count} daily bikes)",
  analyticsRegionalShareTooltip: 'Regional Share',
  analyticsBikesPerDay: '{count} bikes/day',
  analyticsStationsRatio: '{active}/{total} stations',
  analyticsPanel5Title: 'Weekday vs Weekend Commuter Signature',
  analyticsPanel5SubDaily: 'Mon–Fri commuter corridor surge vs. Sat–Sun leisure baseline',
  analyticsPanel5SubHourly: 'Bimodal 08:30 / 17:30 weekday rush peaks vs. unimodal weekend midday curve',
  analyticsDailyProfileBtn: 'Daily Profile',
  analyticsHourlyCurveBtn: 'Hourly Curve',
  analyticsWeekendLeisureAvg: 'Weekend Leisure Avg',
  analyticsWeekdayCommuterAvg: 'Weekday Commuter Avg',
  analyticsWeekdayCommuterShort: 'Weekday Commuter',
  analyticsWeekendLeisureShort: 'Weekend Leisure',
  analyticsWeekdayAvgLabel: 'Weekday Avg',
  analyticsWeekendAvgLabel: 'Weekend Avg',
  analyticsCommuterIndexLabel: 'Commuter Index',
  analyticsOfWeeklyFlow: '{pct}% of weekly flow',
  analyticsLeisureShare: '{pct}% leisure share',
  analyticsRatioUnit: '{ratio}× ratio',
  analyticsPeakDayLabel: 'Peak: {day} ({count})',
  analyticsPanel6Title: 'Top Single-Day Records (Counter Records Podium)',
  analyticsPanel6Subtitle: 'Highest single-day traffic volumes recorded in Brussels history',
  analyticsRecordCountTooltip: 'Record Count',
  analyticsPanel7Title: 'Station Isolator & Photo Inspection',
  analyticsPanel7Subtitle: 'Real-time sensor telemetry + 30-day historical backfill per counter',
  analyticsLiveBackfillBadge: 'LIVE + BACKFILL',
  analyticsAverageSpeed: 'Average speed:',
  analyticsLiveTodayCount: 'Live Today Count',
  analyticsBackfillAvg30d: '30-Day Backfill Avg',
  analyticsTotal30d: '30d Total: {count}',
  analyticsBestDay30d: '30-Day Best Day',
  analyticsPerDayUnit: 'bikes/day',
  analyticsTempSimTitle: 'Temperature & Heatwave Volume Simulator',
  analyticsTempSimSubtitle: 'Simulate biking volume shifts based on degrees (°C)',
  analyticsTempShift: 'Shift: {pct}',
  analyticsSimulatedTempLabel: 'Simulated Weather Temp: {temp}°C',
  analyticsTempRange: 'Range: -15°C to +55°C',
  tempBadgeFreezing: 'Freezing Cold ({temp}°C) — Ice Risk & Significant Reduction',
  tempBadgeCold: 'Cold & Crisp — Winter Commute Reduction',
  tempBadgeMild: 'Mild & Fresh — Growing Cycling Flow',
  tempBadgeOptimal: 'Optimal Warmth & Sunshine — Peak Cycling Comfort',
  tempBadgeSummer: 'High Summer Sunshine — Strong Commute Volume',
  tempBadgeHot: 'Hot Summer Day (≤37°C) — Elevated Flow Maintained',
  tempBadgeHeatwave: 'Heatwave Alert (>37°C) — Cyclist Volume Starts Decreasing',
  tempBadgeExtremeHeat: 'Dangerous Extreme Heat (43°C+) — Sharp Heat Risk Drop',

  // CounterDetails
  counterSelectAria: 'Select bicycle counting station',
  counterCompareStation: 'Compare station',
  counterMapsBtn: 'Open in Google Maps',
  counterCloseAria: 'Close station details',
  counterStationPhoto: 'Station Photo',
  counterTodayTotal: 'Today Total',
  counterTodaySub: 'Bikes counted today',
  counterPastHour: 'Past Hour',
  counterPastHourSub: 'Bikes past hour',
  counterAvgSpeed: 'Avg Cyclist Speed',
  counterMobilitySensor: 'Mobility API Sensor',
  counterPeakHour: 'Peak Hour',
  counterDailyMaxFlow: 'Daily max flow',
  counterRecordsPodium: 'Counter Records Podium',
  counterBestDay: 'Best Day',
  counterBestMonth: 'Best Month',
  counterPeriodTotal: 'Period Total',
  counterSelectedQuery: 'Selected date query',
  counterPeakBaseline: 'Peak Baseline',
  counterSelectedPeriod: 'Selected Period',
  counterBackfillTitle: 'Historical Backfill Query',
  counterLast7d: 'Last 7D',
  counterLast30d: 'Last 30D',
  counterLast90d: 'Last 90D',
  counterDownloadCsvAria: 'Download CSV for {id}',
  counterCsvBtn: 'CSV',
  counterLoadingHistory: 'Fetching 15-minute interval datasets from Brussels Mobility API...',
  counterDuelBtn: 'Duel',

  // HelpTab
  helpTitle: 'Brussels Big Bike Counter User Guide',
  helpSubtitle:
    'Master live bicycle counter telemetry, Rideability Weather, Interactive Analytics Explorer, Open-Data CSV exports, and Gracq Voice 2.0',
  helpJ1Title: '1. Main Dashboard & Rideability Weather',
  helpJ1B1Title: 'Brussels Total Flow:',
  helpJ1B1Body: 'Live cumulative counts across all 18 Brussels Mobility totems with automatic stale-cache resilience.',
  helpJ1B2Title: 'Smart Rideability Weather (/api/weather):',
  helpJ1B2Body: 'Open-Meteo 24h forecast with a 0–100 Rideability Score, Best 2-Hour Ride Window Today, and cyclist gear tips.',
  helpJ1B3Title: 'Stream ON / OFF:',
  helpJ1B3Body: 'Toggle 10-second live streaming polling on or off (OFF by default for FinOps efficiency).',
  helpJ2Title: '2. Interactive Map & Corridor Rollups',
  helpJ2B1Title: 'Map Pins & Counter Drawer:',
  helpJ2B1Body: 'Click any totem to inspect live telemetry, WebP street photography, and switch directly between all 18 stations.',
  helpJ2B2Title: '6 Brussels Cycling Corridors (/api/corridors):',
  helpJ2B2Body: 'Aggregated regional rollups across EU Quarter, Canal Axis, Pentagon, Sonian Forest, Ixelles/ULB, and Woluwe/East corridors.',
  helpJ2B3Title: 'Commute Momentum & Eco Impact:',
  helpJ2B3Body: 'Seasonal surge classification plus estimated kilometres cycled and CO₂ avoided.',
  helpJ3Title: '3. Interactive Analytics Explorer & CSV Exports',
  helpJ3B1Title: 'Corridor Share Breakdown:',
  helpJ3B1Body: 'Visual regional share distribution and station coverage across all 6 Brussels corridors.',
  helpJ3B2Title: 'Weekday vs Weekend Commuter Signature:',
  helpJ3B2Body: 'Toggle between daily averages and the bimodal 08:30 / 17:30 weekday rush curve vs. weekend leisure flow.',
  helpJ3B3Title: 'Open-Data CSV Exports:',
  helpJ3B3Body: 'One-click 2019–2026 historical series CSV export plus live telemetry download via /api/export.csv (RFC-4180 & formula-safe).',
  helpJ4Title: '4. Gracq Voice 2.0, AI Co-Pilot & Platform API',
  helpJ4B1Title: 'Gracq Voice 2.0 (WS /live):',
  helpJ4B1Body: 'Gapless 24kHz PCM playback queue, off-thread 16kHz AudioWorklet mic capture (with ScriptProcessor fallback), real-time barge-in interruption, live input/output transcripts, and seamless goAway reconnect.',
  helpJ4B2Title: 'Gracq AI (Gemini Flash):',
  helpJ4B2Body: 'Live-data grounded cycling assistant with multi-layer FinOps rate limits and 30-minute response deduplication.',
  helpJ4B3Title: 'Observability & OpenAPI (/docs & /api/healthz):',
  helpJ4B3Body: 'Interactive Swagger 3.0 explorer plus live cache warmth and FinOps quota status.',
  helpEndpointsTitle: 'Open Data Sources & Platform Endpoints',
  helpEpBikeBrussels: 'Bike Brussels (bike.brussels)',
  helpEpMobility: 'Brussels Mobility Open Data',
  helpEpLiveCsv: 'Live Counters CSV (/api/export.csv)',
  helpEpHealthz: 'Platform Health (/api/healthz)',
  helpEpCorridors: 'Corridor Rollups (/api/corridors)',
  helpEpWeather: 'Rideability Weather (/api/weather)',
  helpEpLab: 'Ben Baudart Brussels Counters',
  helpEpSwagger: 'Swagger API Docs (/docs)',

  // DocsTab
  docsTitle: 'Brussels Mobility Open Data & Platform API (/docs)',
  docsSubtitle:
    'Interactive OpenAPI 3.0 specification for Brussels bike counters, Rideability Weather, Corridor Rollups, CSV exports, Health/FinOps, and Gracq Voice 2.0',
  docsLiveCsvBtn: 'Live CSV (/api/export.csv)',
  docsOpenApiBtn: 'Download openapi.json',
  docsBadgeWave2: 'Wave 2',
  docsBadgeOpenData: 'Open Data',
  docsBadgeOps: 'Ops',
  docsBadgeAnalytics: 'Analytics',
  docsBadgeVoice2: 'Voice 2.0',
  docsEpWeatherSummary: 'Open-Meteo live weather, 0–100 Brussels Rideability Score, Best 2-Hour Ride Window & 24h forecast',
  docsEpCorridorsSummary: 'Live 6-corridor Brussels regional rollup (EU Quarter, Canal Axis, Pentagon, Sonian Forest, Ixelles/ULB, Woluwe/East)',
  docsEpExportCsvSummary: 'Rate-limited RFC-4180 live counter CSV export with spreadsheet formula-injection neutralization',
  docsEpHealthzSummary: 'Service liveness, uptime, telemetry/weather cache warmth, and FinOps daily LLM quota status',
  docsEpAggregatedSummary: '6-hour SWR reconciled 2018–2026 monthly series, annual totals, and weekday/weekend averages',
  docsEpLiveVoiceSummary: 'Gracq Voice 2.0 — 16kHz AudioWorklet PCM input, gapless 24kHz PCM output, barge-in interrupted, live transcripts & goAway reconnect',
  mapSkipToStations: 'Skip interactive map to accessible station list',
  mapAccessibleStationsAria: 'Accessible station quick-jump list',
  mapStationQuickJump: 'Open station details',
  docsServerSelectAria: 'Select API server',
  a11yChartDataSummary: 'Accessible data table summary',
  a11yMonthColumn: 'Month',
  a11yDateColumn: 'Date',
  a11yCountColumn: 'Bikes',
  a11yCorridorColumn: 'Corridor',
  a11yShareColumn: 'Regional share',
  a11yWeekdayColumn: 'Weekday',
  a11yWeekendColumn: 'Weekend',
  errorBoundaryTitle: 'Something went wrong',
  errorBoundaryDescription: 'This view could not be displayed right now. You can retry without losing your place, or reload the page.',
  errorBoundaryRetry: 'Try again',
  errorBoundaryReload: 'Reload page',
} as const;

export type TranslationKey = keyof typeof EN_TRANSLATIONS;

const FR_TRANSLATIONS: Record<TranslationKey, string> = {
  // Header & Navigation
  appTitle: 'Compteur Vélo Bruxelles',
  skipToMainContent: 'Aller au contenu principal',
  mainNavAria: 'Navigation principale',
  navDashboard: 'Tableau de bord',
  navMap: 'Carte',
  navStats: 'Stats',
  navHelp: 'Aide',
  navDocs: '/docs',
  streamOn: 'FLUX ACTIF',
  streamOff: 'FLUX ARRÊTÉ',
  streamOnTooltip: 'Flux temps réel 10s actif. Cliquer pour mettre en pause.',
  streamOffTooltip: 'Flux en pause (par défaut). Cliquer pour activer le flux temps réel 10s.',
  allCounters: 'Tous les compteurs ({count})',
  dataSourcesTitle: 'Sources de données & Liens',
  lightMode: 'Mode clair',
  darkMode: 'Mode sombre',
  languageLabel: 'Langue',
  gracqAssistant: 'Assistant IA Gracq',
  sharePulse: 'Partager',

  // Stale / Offline Banner
  staleDataBanner: 'Affichage de données en cache ou de secours pendant la mise à jour des flux.',
  staleBikeBanner: 'Le flux des compteurs Bruxelles Mobilité est temporairement inaccessible — affichage en cache ou indisponible.',
  staleWeatherBanner: 'La météo Open-Meteo utilise une estimation en cache/hors ligne — les compteurs vélo restent en direct.',
  staleDataOffline: 'Vous semblez hors ligne — affichage des données cyclables bruxelloises en cache.',
  staleDataRetry: 'Réessayer',

  // Hero & Dashboard
  totalFlowLabel: 'Flux total Bruxelles • Modèle 2026 + Direct (Jan–{month} {day})',
  counterActiveLabel: 'Compteur {id} actif (2026 Cumul)',
  liveStreamActive: 'Flux temps réel 10s actif',
  liveStreamOff: 'Flux temps réel arrêté',
  todayLive: "Aujourd'hui : +{count} vélos",
  todayUnavailable: "Aujourd'hui : indisponible",
  pastHour: 'Dernière heure : +{count}/h',
  heroProvenance: 'Source : API Bruxelles Mobilité ({source}) · Au {time} · Cumul = base mensuelle 2026 + direct du jour',
  weatherLoading: 'Chargement de la météo bruxelloise via Open-Meteo…',
  weatherUnavailable: 'Météo Open-Meteo temporairement indisponible',
  weatherProvenance: 'Source : Open-Meteo · Au {time}',
  weatherFallbackProvenance: 'Estimation saisonnière simulée hors ligne — Open-Meteo inaccessible',
  ecoLoading: 'Chargement du flux des compteurs Bruxelles Mobilité…',
  ecoUnavailable: 'Indisponible — flux des compteurs Bruxelles Mobilité inaccessible',
  ecoProvenance: 'Source : API Bruxelles Mobilité ({source}) · Au {time}',
  ecoMethodologyNote: 'Modélisé à 4,2 km/trajet · 171 g CO₂/km',
  stationAltSuffix: 'Station de comptage vélo {label}',
  fullYearProj: 'Projection annuelle :',
  yoyGrowth: '(+0,5 % / an)',
  inspectDetails: 'Voir les détails',
  cyclingIndex: 'Indice Vélo',
  busiestCorridors: "Axes cyclables les plus fréquentés (Classement du jour)",
  viewComparativeMap: 'Voir la carte comparative',
  allStations: 'Toutes les stations de comptage à Bruxelles ({count})',
  inspectHistory: 'Historique & Google Maps',
  todayCount: "{count} aujourd'hui",
  bikesUnit: 'vélos',
  rank1: '1re place',
  rank2: '2e place',
  rank3: '3e place',
  compareLabel: 'Comparer',
  comparingBanner: 'Comparaison {primary} vs {secondary}',
  clearCompare: 'Effacer',
  deltaVsBaseline: 'vs référence',
  heroTargetProgress: 'Objectif saison 2026 (13,51M)',
  heroLeadingCorridor: 'Corridor en tête',
  heroActiveNetwork: 'Réseau actif',
  heroYtdDailyAvg: 'Moy. YTD 2026 : {count}/j',

  // RideabilityCard
  cityBrussels: 'Bruxelles',
  rideabilityBadge: 'Indice Cyclabilité Bruxelles',
  rideabilityScoreLabel: 'Cyclabilité',
  tierOptimal: 'Optimal',
  tierGood: 'Bon',
  tierBreezyDamp: 'Venteux / Humide',
  tierChallenging: 'Difficile',
  bestRideWindow: 'Meilleur créneau 2h (24h)',
  tomorrowPrefix: 'Demain',
  noRideWindow: 'Prévision horaire indisponible',
  rainChance: 'pluie',
  gustsLabel: 'rafales',
  windLabel: 'Vent',
  humidityLabel: 'Humidité',
  flowImpact: 'Impact flux',
  hourlyForecastTitle: 'Pluie % & Rafales (24h)',
  gearTipsTitle: 'Conseils équipement cycliste',
  refreshWeather: 'Actualiser la météo',
  sourceLive: 'En direct',
  sourceCache: 'En cache',
  sourceStale: 'Cache expiré',
  sourceFallback: 'Secours hors ligne',
  sourceUnavailable: 'Indisponible',

  // EcoImpactTicker
  ecoTitle: 'Impact écologique en direct & Dynamique des corridors',
  ecoSubtitle: "Aujourd'hui sur {active}/{total} totems actifs",
  kmCycledLabel: 'Km parcourus estimés',
  co2AvoidedLabel: 'CO₂ évité',
  carTripsDisplacedLabel: 'Trajets voiture évités',
  surgingCorridorsLabel: 'Tendance par corridor',
  surgeBadge: 'PIC',
  elevatedBadge: 'HAUSSE',
  normalBadge: 'STABLE',
  quietBadge: 'CALME',
  shareCardCta: 'Partager la carte',

  // ShareSnapshotModal
  shareModalTitle: 'Carte Pulse Vélo Bruxelles',
  shareModalSubtitle: 'Téléchargez une carte partageable ou exportez les données ouvertes (CC-BY-SA-4.0).',
  downloadPng: 'Télécharger PNG',
  copySummary: 'Copier le résumé & lien',
  copied: 'Copié !',
  shareNative: 'Partager',
  openDataExportTitle: 'Export Open Data',
  exportCsv: 'Télécharger CSV (RFC-4180)',
  exportJson: 'Télécharger JSON',
  apiCsvLink: 'CSV API en direct',
  closeModal: 'Fermer',
  closeHint: 'Appuyez sur Échap ou cliquez en dehors pour fermer',
  snapshotYtd: 'PASSAGES 2026 CUMUL',
  snapshotToday: "AUJOURD'HUI",
  snapshotRideability: 'SCORE CYCLABILITÉ',
  snapshotCo2: 'CO₂ ÉVITÉ AUJOURD’HUI',
  snapshotKm: 'KM VÉLO AUJOURD’HUI',
  snapshotCars: 'TRAJETS AUTO ÉVITÉS',
  snapshotTopCorridor: 'CORRIDOR EN TÊTE',
  snapshotRegionLabel: '{date} • Région de Bruxelles',
  snapshotStationPrefix: 'Station : {id}',

  // Gracq AI & Voice 2.0 Drawer
  gracqSubtitle: 'Gemini Flash (Réflexion rapide • Protégé)',
  gracqWelcome:
    "Bonjour ! Connecté à l'API Bruxelles Mobilité, à la météo Open-Meteo et à Gemini Flash. Posez vos questions sur les compteurs vélo ou les itinéraires !",
  gracqPlaceholderChat: 'Demander à Gracq...',
  gracqPlaceholderImage: "Décrire l'image à générer...",
  gracqPlaceholderMap: 'Poser une question sur un lieu...',
  gracqSampleImagePrompt: 'Un vélo futuriste à Bruxelles...',
  gracqSampleMapPrompt: 'Où se trouve le réparateur vélo le plus proche de la Grand-Place ?',
  gracqImagePromptPrefix: 'Générer une image : {prompt}',
  gracqImageFailed: "Échec de la génération d'image.",
  gracqGeneratedImageAlt: 'Image générée',
  gracqMapQueryPrefix: 'Requête carte : {prompt}',
  gracqMapSourcesHeading: 'Sources :',
  gracqThinking: 'Réflexion...',
  gracqError: 'Erreur de connexion à Gracq.',
  gracqSendAria: 'Envoyer',
  mapsGrounding: 'Ancrage Maps',
  generateImage: 'Générer une image',
  closePanel: 'Fermer le panneau',
  connectVoice: 'Activer la voix',
  speakToGracq: 'Parler à Gracq',
  stopRecording: "Arrêter l'enregistrement",
  voiceReconnecting: 'Reconnexion vocale...',
  voiceSpeaking: 'Gracq parle...',
  voiceListeningWorklet: 'Écoute (AudioWorklet)',
  voiceListeningPcm: 'Écoute (PCM)',
  voiceConnected: 'Voix 2.0 connectée',
  voiceMuteBtn: 'Couper',
  voiceDisconnectBtn: 'Déconnecter',

  // Info Modal & Footer
  infoModalTitle: 'Sources de données & Liens API',
  infoModalDesc:
    'Brussels Big Bike Counter fournit des statistiques cyclables en temps réel à partir des données ouvertes officielles.',
  infoBikeBrussels: 'Portail officiel Bike Brussels (bike.brussels)',
  infoBikeBrusselsSub: 'Infrastructure cyclable et stratégie régionale bruxelloise',
  infoSwagger: 'Documentation API Swagger interactive (/docs)',
  infoSwaggerSub: 'Spécifications OpenAPI 3.0 complètes pour Mobility API et proxy',
  infoMobility: 'Open Data Bruxelles Mobilité',
  infoMobilitySub: 'API officielle de comptage vélo en temps réel',
  infoLab: 'Brussels Bike Counters (Lab)',
  infoLabSub: 'Conception originale par @benbaudart',
  footerLive: 'Direct (10s)',
  footerStreamOff: 'Flux arrêté',
  footerGitHub: 'GitHub',
  footerMadeWith: 'Conçu avec ❤️ par',
  footerPrivacy: 'Confidentialité',
  footerCookies: 'Cookies',
  privacyTitle: 'Confidentialité & Open Data',
  privacyTelemetry:
    'Les comptages vélo et prévisions météo proviennent des sources ouvertes Bruxelles Mobilité et Open-Meteo sans compte ni authentification.',
  privacyAi:
    'Les requêtes optionnelles vers Gracq IA et Voix transitent sans état vers Gemini via Cloud Run ; aucun profil ni historique utilisateur n’est conservé.',
  privacyStorage:
    'Seule votre préférence de langue (fb-bxl-lang) est enregistrée localement dans votre navigateur.',
  privacyAnalytics:
    'La mesure d’audience optionnelle GA4 (nd-analytics.js) fonctionne sans publicité ni suivi inter-sites, et reste modifiable à tout moment via Cookies.',
  privacyDataSourcesLink: 'Ouvrir Sources de données & API',
  footerBuiltBy: "Conçu avec ❤️ par l'équipe Agentic Platform chez",
  footerCookiePrefs: 'Préférences cookies',
  footerInfo: 'Infos',
  footerDeployedTo: 'DÉPLOYÉ SUR',
  footerAnd: 'ET',

  // MapTab
  mapTitle: 'Carte des Corridors 2.0',
  mapStationsCount: '{visible}/{total} Stations',
  mapSubtitle: 'Marqueurs proportionnels au flux avec halos de pic • Cliquez sur un totem pour inspecter ou comparer',
  mapFlowMetricAria: 'Indicateur d’intensité du flux',
  mapMetricHour: 'Dernière heure',
  mapMetricToday: "Aujourd'hui",
  mapMetricYtd: 'Cumul',
  mapStationDuel: 'Duel de stations',
  mapCompareMonths: 'Comparer les mois',
  mapPrimaryMonthAria: 'Mois principal',
  mapCompareMonthAria: 'Mois de comparaison',
  mapVsLabel: 'vs',
  mapLayerAria: 'Sélecteur de fond de carte',
  mapLayerGoogleStreets: 'Google Maps',
  mapLayerGoogleSatellite: 'Satellite',
  mapLayerOsm: 'OpenStreetMap',
  mapSearchPlaceholder: 'Rechercher ID station, rue, code postal, commune...',
  mapSearchAria: 'Rechercher des stations vélo à Bruxelles',
  mapClearSearchAria: 'Effacer la recherche',
  mapCommunesBtn: 'Communes',
  mapResetFilters: 'Réinitialiser les filtres',
  mapEmptyTitle: 'Aucune station correspondante',
  mapEmptyDesc: 'Essayez un autre terme de recherche, corridor ou filtre de commune.',
  mapFilterCorridorAria: 'Filtrer par corridor',
  mapAllCorridors: 'Tous les corridors ({count})',
  mapFilterCommuneAria: 'Filtrer par commune',
  mapAllCommunes: 'Toutes les communes',
  mapPopupDelta: 'Écart :',
  mapPopupHour: 'Heure',
  mapPopupToday: "Auj.",
  mapPopupYtd: 'Cumul',
  mapPopupAvgSpeed: 'Vitesse moy. :',
  mapPopupInspect: 'Inspecter',
  mapPopupDuel: 'Duel',
  mapLegendIntensity: 'Intensité ({metric}) :',
  mapLegendSurge: 'Halo de pic (≥+25 %)',
  mapLegendElevated: 'En hausse (≥+10 %)',
  mapLegendNormal: 'Flux normal',
  mapLegendQuiet: 'Calme (≤-20 %)',
  mapLegendScaleNote: 'La taille du marqueur et le halo sont proportionnels au flux en direct',
  mapTileFallbackNotice: 'Fournisseur de tuiles indisponible — basculement automatique vers {provider}.',
  mapDismissNotice: 'Masquer',

  // StationDuelModal
  duelTitle: 'Duel de stations en direct',
  duelSubtitle: 'Écart de flux en direct, historique sur 30 jours, vitesse et heure de pointe',
  duelCopiedLink: 'Lien ?compare copié !',
  duelShareLink: 'Partager ?compare={pair}',
  duelCloseAria: 'Fermer le duel de stations',
  duelStationALabel: 'Station A (Émeraude)',
  duelStationBLabel: 'Station B (Bleu)',
  duelSelectStationAAria: 'Sélectionner la station A',
  duelSelectStationBAria: 'Sélectionner la station B',
  duelSwapAria: 'Inverser Station A et Station B',
  duelSwapTitle: 'Inverser les stations',
  duelTodayFlow: 'Trafic du jour',
  duelPastHourFlow: 'Flux dernière heure',
  duelYtdCumulative: 'Cumul annuel (YTD)',
  duelBikesPerHourUnit: 'vélos/h',
  duelLiveDelta: 'Écart en direct (A − B)',
  duelCombinedShare: '{id} : {pct} % du flux journalier combiné',
  duelHistoryTitle: 'Superposition historique sur 30 jours',
  duelPerDaySuffix: '/j',
  duelLoadingHistory: 'Chargement des données comparatives sur 30 jours pour {stationA} vs {stationB}...',
  duelSpeedShowdown: 'Duel de vitesse',
  duelPeakHourShowdown: 'Duel heure de pointe',
  duelPeakDayBaseline: 'Record journalier de référence',
  duelTie: 'Égalité',
  duelWinner: 'Vainqueur : {id}',
  duelInspectStation: 'Inspecter {id}',
  duelPerHourUnit: '/h',

  // AnalyticsTab
  analyticsBadge: 'Explorateur analytique interactif',
  analyticsVerifiedAsOf: 'Totaux officiels vérifiés • Au {date}',
  analyticsMainTitle: 'Croissance cyclable pluriannuelle & Statistiques agrégées à Bruxelles',
  analyticsMainSubtitle:
    'Progression historique cumulée (2018-2026) — la somme des 12 mois de chaque année correspond à 100 % au total annuel',
  analyticsYtdLabel: '2026 Cumul ({range})',
  analyticsYtdBreakdown: 'Totaux mensuels vérifiés + mois en cours',
  analyticsProjTitle: 'Projection annuelle 2026',
  analyticsProjSub: '+0,5 % vs record 2025 (13,45M)',
  analyticsCompareYears: 'Comparer les années :',
  analyticsCurrentYearTag: '(En cours)',
  analyticsExportCsv: 'Exporter CSV 2019–2026',
  analyticsExportedCsv: 'CSV 2019–2026 exporté',
  analyticsLiveCountersCsv: 'CSV compteurs en direct',
  analyticsAnnualTotalRow: 'Total annuel',
  analyticsPanel1Title: 'Statistiques agrégées de tous les compteurs (Vue en points)',
  analyticsPanel1Subtitle: 'Comparaison mensuelle des volumes de 2019 à 2026 ({range} 2026 réconcilié en direct)',
  analyticsUpcomingMonth: 'Mois à venir',
  analyticsMtdTooltip: '{count} vélos (Cumul mois • Rythme {month} : {pace})',
  analyticsPanel2Title: 'Comparaison mensuelle du volume cycliste (Par mois)',
  analyticsPanel2Subtitle: 'Comptages agrégés par mois de 2019 à 2026 (Jan–Août complets + Sep en cours)',
  analyticsPanel3Title: 'Totaux annuels (Par année)',
  analyticsPanel3Subtitle: 'Totaux par année (2018 - 2026 cumul + projection annuelle)',
  analyticsRecordedTotalYtd: 'Total enregistré / Cumul',
  analyticsProjectedRemaining: 'Reste projeté (Sep–Déc)',
  analyticsRecord2025: 'Record 2025 :',
  analyticsProjShort: 'Proj. :',
  analyticsPanel4Title: 'Répartition par corridor',
  analyticsPanel4Subtitle: 'Part régionale sur les 6 axes cyclables majeurs de Bruxelles ({count} vélos/jour)',
  analyticsRegionalShareTooltip: 'Part régionale',
  analyticsBikesPerDay: '{count} vélos/j',
  analyticsStationsRatio: '{active}/{total} stations',
  analyticsPanel5Title: 'Profil pendulaire Semaine vs Week-end',
  analyticsPanel5SubDaily: 'Flux pendulaire lun–ven vs référence loisir sam–dim',
  analyticsPanel5SubHourly: 'Pointes bimodales 08h30 / 17h30 en semaine vs courbe de mi-journée le week-end',
  analyticsDailyProfileBtn: 'Profil journalier',
  analyticsHourlyCurveBtn: 'Courbe horaire',
  analyticsWeekendLeisureAvg: 'Moy. loisir week-end',
  analyticsWeekdayCommuterAvg: 'Moy. pendulaire semaine',
  analyticsWeekdayCommuterShort: 'Pendulaire semaine',
  analyticsWeekendLeisureShort: 'Loisir week-end',
  analyticsWeekdayAvgLabel: 'Moy. semaine',
  analyticsWeekendAvgLabel: 'Moy. week-end',
  analyticsCommuterIndexLabel: 'Indice pendulaire',
  analyticsOfWeeklyFlow: '{pct} % du flux hebdo',
  analyticsLeisureShare: '{pct} % part loisir',
  analyticsRatioUnit: 'ratio {ratio}×',
  analyticsPeakDayLabel: 'Pic : {day} ({count})',
  analyticsPanel6Title: 'Records journaliers absolus (Podium des compteurs)',
  analyticsPanel6Subtitle: 'Plus hauts volumes journaliers enregistrés dans l’histoire bruxelloise',
  analyticsRecordCountTooltip: 'Volume record',
  analyticsPanel7Title: 'Isolateur de station & Photo du site',
  analyticsPanel7Subtitle: 'Télémétrie capteur en direct + historique 30 jours par compteur',
  analyticsLiveBackfillBadge: 'DIRECT + HISTORIQUE',
  analyticsAverageSpeed: 'Vitesse moyenne :',
  analyticsLiveTodayCount: 'Comptage du jour',
  analyticsBackfillAvg30d: 'Moyenne 30 jours',
  analyticsTotal30d: 'Total 30j : {count}',
  analyticsBestDay30d: 'Meilleur jour (30j)',
  analyticsPerDayUnit: 'vélos/j',
  analyticsTempSimTitle: 'Simulateur Température & Canicule',
  analyticsTempSimSubtitle: 'Simuler l’impact de la température (°C) sur le trafic vélo',
  analyticsTempShift: 'Variation : {pct}',
  analyticsSimulatedTempLabel: 'Température simulée : {temp}°C',
  analyticsTempRange: 'Plage : -15°C à +55°C',
  tempBadgeFreezing: 'Gel intense ({temp}°C) — Risque de verglas & forte baisse',
  tempBadgeCold: 'Froid & Sec — Baisse hivernale des trajets',
  tempBadgeMild: 'Doux & Frais — Flux cyclable en hausse',
  tempBadgeOptimal: 'Chaleur idéale & Soleil — Confort maximal à vélo',
  tempBadgeSummer: 'Grand soleil d’été — Fort volume pendulaire',
  tempBadgeHot: 'Forte chaleur estivale (≤37°C) — Flux élevé maintenu',
  tempBadgeHeatwave: 'Alerte canicule (>37°C) — Début de baisse du trafic vélo',
  tempBadgeExtremeHeat: 'Chaleur extrême dangereuse (43°C+) — Chute liée au risque thermique',

  // CounterDetails
  counterSelectAria: 'Sélectionner une station de comptage vélo',
  counterCompareStation: 'Comparer',
  counterMapsBtn: 'Ouvrir dans Google Maps',
  counterCloseAria: 'Fermer les détails de la station',
  counterStationPhoto: 'Photo de la station',
  counterTodayTotal: 'Total du jour',
  counterTodaySub: "Vélos comptés aujourd'hui",
  counterPastHour: 'Dernière heure',
  counterPastHourSub: 'Vélos dernière heure',
  counterAvgSpeed: 'Vitesse moy. cycliste',
  counterMobilitySensor: 'Capteur API Mobilité',
  counterPeakHour: 'Heure de pointe',
  counterDailyMaxFlow: 'Flux maximal journalier',
  counterRecordsPodium: 'Podium des records du compteur',
  counterBestDay: 'Meilleur jour',
  counterBestMonth: 'Meilleur mois',
  counterPeriodTotal: 'Total période',
  counterSelectedQuery: 'Période sélectionnée',
  counterPeakBaseline: 'Référence de pointe',
  counterSelectedPeriod: 'Période choisie',
  counterBackfillTitle: 'Requête historique détaillée',
  counterLast7d: '7 jours',
  counterLast30d: '30 jours',
  counterLast90d: '90 jours',
  counterDownloadCsvAria: 'Télécharger le CSV pour {id}',
  counterCsvBtn: 'CSV',
  counterLoadingHistory: 'Récupération des données par tranches de 15 min depuis l’API Bruxelles Mobilité...',
  counterDuelBtn: 'Duel',

  // HelpTab
  helpTitle: 'Guide utilisateur — Compteur Vélo Bruxelles',
  helpSubtitle:
    'Maîtrisez la télémétrie des compteurs vélo, la météo cyclable, l’explorateur analytique, les exports CSV Open Data et Gracq Voice 2.0',
  helpJ1Title: '1. Tableau de bord & Météo Cyclabilité',
  helpJ1B1Title: 'Flux total Bruxelles :',
  helpJ1B1Body: 'Comptages cumulés en direct sur les 18 totems Bruxelles Mobilité avec résilience automatique en cache.',
  helpJ1B2Title: 'Météo Cyclabilité (/api/weather) :',
  helpJ1B2Body: 'Prévisions Open-Meteo 24h avec score de cyclabilité 0–100, meilleur créneau de 2h et conseils équipement.',
  helpJ1B3Title: 'Flux ACTIF / ARRÊTÉ :',
  helpJ1B3Body: 'Activer ou couper le rafraîchissement temps réel toutes les 10s (désactivé par défaut pour l’efficience FinOps).',
  helpJ2Title: '2. Carte interactive & Synthèse par corridor',
  helpJ2B1Title: 'Marqueurs & Fiche compteur :',
  helpJ2B1Body: 'Cliquez sur un totem pour voir sa télémétrie en direct, sa photo de rue WebP et naviguer entre les 18 stations.',
  helpJ2B2Title: '6 corridors cyclables (/api/corridors) :',
  helpJ2B2Body: 'Agrégations régionales sur le Quartier Européen, le Canal, le Pentagone, la Forêt de Soignes, Ixelles/ULB et Woluwe/Est.',
  helpJ2B3Title: 'Dynamique pendulaire & Impact éco :',
  helpJ2B3Body: 'Classification saisonnière des pics ainsi que kilomètres parcourus et CO₂ évité estimés.',
  helpJ3Title: '3. Explorateur analytique & Exports CSV',
  helpJ3B1Title: 'Répartition par corridor :',
  helpJ3B1Body: 'Distribution régionale visuelle et couverture des stations sur les 6 corridors bruxellois.',
  helpJ3B2Title: 'Profil Semaine vs Week-end :',
  helpJ3B2Body: 'Basculez entre moyennes journalières et courbe horaire bimodale 08h30 / 17h30 vs flux week-end.',
  helpJ3B3Title: 'Exports CSV Open Data :',
  helpJ3B3Body: 'Export CSV 2019–2026 en un clic et téléchargement en direct via /api/export.csv (RFC-4180 sécurisé).',
  helpJ4Title: '4. Gracq Voice 2.0, Copilote IA & API Plateforme',
  helpJ4B1Title: 'Gracq Voice 2.0 (WS /live) :',
  helpJ4B1Body: 'Lecture audio PCM 24kHz fluide, capture micro AudioWorklet 16kHz (avec repli ScriptProcessor), interruption en direct, transcriptions et reconnexion goAway.',
  helpJ4B2Title: 'Gracq IA (Gemini Flash) :',
  helpJ4B2Body: 'Assistant cyclable ancré sur les données en direct avec limites FinOps multicouches et cache 30 min.',
  helpJ4B3Title: 'Observabilité & OpenAPI (/docs & /api/healthz) :',
  helpJ4B3Body: 'Explorateur interactif Swagger 3.0 avec état des caches et quotas FinOps en direct.',
  helpEndpointsTitle: 'Sources Open Data & Points d’accès API',
  helpEpBikeBrussels: 'Bike Brussels (bike.brussels)',
  helpEpMobility: 'Open Data Bruxelles Mobilité',
  helpEpLiveCsv: 'CSV compteurs en direct (/api/export.csv)',
  helpEpHealthz: 'Santé plateforme (/api/healthz)',
  helpEpCorridors: 'Synthèse corridors (/api/corridors)',
  helpEpWeather: 'Météo Cyclabilité (/api/weather)',
  helpEpLab: 'Compteurs Bruxelles (Ben Baudart)',
  helpEpSwagger: 'Documentation API Swagger (/docs)',

  // DocsTab
  docsTitle: 'Open Data Bruxelles Mobilité & API Plateforme (/docs)',
  docsSubtitle:
    'Spécification interactive OpenAPI 3.0 : compteurs vélo, météo cyclable, corridors, exports CSV, santé/FinOps et Gracq Voice 2.0',
  docsLiveCsvBtn: 'CSV en direct (/api/export.csv)',
  docsOpenApiBtn: 'Télécharger openapi.json',
  docsBadgeWave2: 'Vague 2',
  docsBadgeOpenData: 'Open Data',
  docsBadgeOps: 'Ops',
  docsBadgeAnalytics: 'Analytique',
  docsBadgeVoice2: 'Voix 2.0',
  docsEpWeatherSummary: 'Météo Open-Meteo en direct, score de cyclabilité 0–100, meilleur créneau de 2h et prévisions 24h',
  docsEpCorridorsSummary: 'Agrégation régionale en direct sur 6 corridors (Quartier Européen, Canal, Pentagone, Soignes, Ixelles/ULB, Woluwe)',
  docsEpExportCsvSummary: 'Export CSV en direct RFC-4180 avec limitation de débit et protection contre l’injection de formules',
  docsEpHealthzSummary: 'Disponibilité du service, uptime, état des caches télémétrie/météo et quotas quotidiens FinOps LLM',
  docsEpAggregatedSummary: 'Séries mensuelles 2018–2026 réconciliées (cache SWR 6h), totaux annuels et moyennes semaine/week-end',
  docsEpLiveVoiceSummary: 'Gracq Voice 2.0 — entrée PCM 16kHz AudioWorklet, sortie PCM 24kHz continue, interruption, transcriptions et reconnexion goAway',
  mapSkipToStations: 'Passer la carte interactive vers la liste des stations',
  mapAccessibleStationsAria: 'Liste accessible des stations',
  mapStationQuickJump: 'Ouvrir les détails de la station',
  docsServerSelectAria: 'Sélectionner le serveur API',
  a11yChartDataSummary: 'Résumé des données en tableau accessible',
  a11yMonthColumn: 'Mois',
  a11yDateColumn: 'Date',
  a11yCountColumn: 'Vélos',
  a11yCorridorColumn: 'Corridor',
  a11yShareColumn: 'Part régionale',
  a11yWeekdayColumn: 'Semaine',
  a11yWeekendColumn: 'Week-end',
  errorBoundaryTitle: 'Une erreur est survenue',
  errorBoundaryDescription: 'Cette vue ne peut pas être affichée pour le moment. Vous pouvez réessayer ou recharger la page.',
  errorBoundaryRetry: 'Réessayer',
  errorBoundaryReload: 'Recharger la page',
};

const NL_TRANSLATIONS: Record<TranslationKey, string> = {
  // Header & Navigation
  appTitle: 'Brussel Fietsteller',
  skipToMainContent: 'Ga naar hoofdinhoud',
  mainNavAria: 'Hoofdnavigatie',
  navDashboard: 'Dashboard',
  navMap: 'Kaart',
  navStats: 'Statistieken',
  navHelp: 'Help',
  navDocs: '/docs',
  streamOn: 'STREAM AAN',
  streamOff: 'STREAM UIT',
  streamOnTooltip: 'Realtime 10s-stream actief. Klik om te pauzeren.',
  streamOffTooltip: 'Stream gepauzeerd (standaard). Klik om realtime 10s-stream in te schakelen.',
  allCounters: 'Alle Brusselse tellers ({count})',
  dataSourcesTitle: 'Gegevensbronnen & Links',
  lightMode: 'Lichte modus',
  darkMode: 'Donkere modus',
  languageLabel: 'Taal',
  gracqAssistant: 'Gracq AI-assistent',
  sharePulse: 'Deel Pulse',

  // Stale / Offline Banner
  staleDataBanner: 'Gecachte of terugvalgegevens worden getoond terwijl live feeds vernieuwen.',
  staleBikeBanner: 'De live telpalenfeed van Brussel Mobiliteit is tijdelijk onbereikbaar — gecachte of niet-beschikbare status getoond.',
  staleWeatherBanner: 'Open-Meteo toont een gecachte/offline weerschatting — de Brusselse telpalen blijven live.',
  staleDataOffline: 'Je lijkt offline — gecachte Brusselse fietsgegevens worden getoond.',
  staleDataRetry: 'Opnieuw proberen',

  // Hero & Dashboard
  totalFlowLabel: 'Brussel Totale Stroom • 2026 Model + Live (Jan–{month} {day})',
  counterActiveLabel: 'Teller {id} actief (2026 YTD)',
  liveStreamActive: 'Live 10s-stream actief',
  liveStreamOff: 'Live stream uit',
  todayLive: 'Vandaag live: +{count} fietsen',
  todayUnavailable: 'Vandaag: niet beschikbaar',
  pastHour: 'Afgelopen uur: +{count}/u',
  heroProvenance: 'Bron: Brussel Mobiliteit API ({source}) · Stand {time} · YTD combineert maandbasis 2026 + live vandaag',
  weatherLoading: 'Live Brussels weer laden via Open-Meteo…',
  weatherUnavailable: 'Open-Meteo live weer tijdelijk niet beschikbaar',
  weatherProvenance: 'Bron: Open-Meteo · Stand {time}',
  weatherFallbackProvenance: 'Gesimuleerde offline seizoensschatting — Open-Meteo onbereikbaar',
  ecoLoading: 'Live telpalenfeed Brussel Mobiliteit laden…',
  ecoUnavailable: 'Niet beschikbaar — live telpalenfeed Brussel Mobiliteit onbereikbaar',
  ecoProvenance: 'Bron: Brussel Mobiliteit API ({source}) · Stand {time}',
  ecoMethodologyNote: 'Gemodelleerd op 4,2 km/rit · 171 g CO₂/km',
  stationAltSuffix: 'Fietstelstation {label}',
  fullYearProj: 'Jaarprognose:',
  yoyGrowth: '(+0,5% j-o-j)',
  inspectDetails: 'Details bekijken',
  cyclingIndex: 'Fietsindex',
  busiestCorridors: 'Drukste Brusselse fietsroutes (Dagklassement)',
  viewComparativeMap: 'Bekijk vergelijkende kaart',
  allStations: 'Alle Brusselse fietstelstations ({count})',
  inspectHistory: 'Historiek & Google Maps',
  todayCount: '{count} vandaag',
  bikesUnit: 'fietsen',
  rank1: '1e plaats',
  rank2: '2e plaats',
  rank3: '3e plaats',
  compareLabel: 'Vergelijk',
  comparingBanner: 'Vergelijking {primary} vs {secondary}',
  clearCompare: 'Wissen',
  deltaVsBaseline: 't.o.v. basis',
  heroTargetProgress: 'Seizoensdoel 2026 (13,51M)',
  heroLeadingCorridor: 'Drukste corridor vandaag',
  heroActiveNetwork: 'Actief netwerk',
  heroYtdDailyAvg: 'YTD-gem. 2026: {count}/dag',

  // RideabilityCard
  cityBrussels: 'Brussel',
  rideabilityBadge: 'Brussel Fietsbaarheid',
  rideabilityScoreLabel: 'Fietsbaarheid',
  tierOptimal: 'Optimaal',
  tierGood: 'Goed',
  tierBreezyDamp: 'Winderig / Vochtig',
  tierChallenging: 'Uitdagend',
  bestRideWindow: 'Beste 2-uursvenster (24u)',
  tomorrowPrefix: 'Morgen',
  noRideWindow: 'Uurvoorspelling niet beschikbaar',
  rainChance: 'regen',
  gustsLabel: 'windstoten',
  windLabel: 'Wind',
  humidityLabel: 'Luchtvochtigheid',
  flowImpact: 'Stroomimpact',
  hourlyForecastTitle: '24u Regen % & Windstoten',
  gearTipsTitle: 'Fietstips & Uitrusting',
  refreshWeather: 'Weer vernieuwen',
  sourceLive: 'Live',
  sourceCache: 'Cache',
  sourceStale: 'Verouderde cache',
  sourceFallback: 'Offline terugval',
  sourceUnavailable: 'Niet beschikbaar',

  // EcoImpactTicker
  ecoTitle: 'Live Ecologische Impact & Corridortrends',
  ecoSubtitle: 'Vandaag over {active}/{total} actieve telpalen',
  kmCycledLabel: 'Geschatte km gefietst',
  co2AvoidedLabel: 'CO₂ vermeden',
  carTripsDisplacedLabel: 'Autoritten vermeden',
  surgingCorridorsLabel: 'Corridormomentum',
  surgeBadge: 'PIEK',
  elevatedBadge: 'STIJGING',
  normalBadge: 'STABIEL',
  quietBadge: 'RUSTIG',
  shareCardCta: 'Deel Impactkaart',

  // ShareSnapshotModal
  shareModalTitle: 'Brussel Fiets Pulse Kaart',
  shareModalSubtitle: 'Download een deelbare Pulse-kaart of exporteer open fietsdata (CC-BY-SA-4.0).',
  downloadPng: 'Download PNG-kaart',
  copySummary: 'Kopieer samenvatting & link',
  copied: 'Gekopieerd!',
  shareNative: 'Delen',
  openDataExportTitle: 'Open-Data Export',
  exportCsv: 'Download CSV (RFC-4180)',
  exportJson: 'Download JSON',
  apiCsvLink: 'Live API CSV',
  closeModal: 'Sluiten',
  closeHint: 'Druk op Esc of klik buiten om te sluiten',
  snapshotYtd: '2026 YTD PASSAGES',
  snapshotToday: 'VANDAAG LIVE',
  snapshotRideability: 'FIETSBAARHEIDSSCORE',
  snapshotCo2: 'CO₂ VERMEDEN VANDAAG',
  snapshotKm: 'KM GEFIETST VANDAAG',
  snapshotCars: 'AUTORITTEN VERMEDEN',
  snapshotTopCorridor: 'DRUKSTE CORRIDOR',
  snapshotRegionLabel: '{date} • Brussels Gewest',
  snapshotStationPrefix: 'Station: {id}',

  // Gracq AI & Voice 2.0 Drawer
  gracqSubtitle: 'Gemini Flash (Snel denken • Beveiligd)',
  gracqWelcome:
    'Hallo! Verbonden met Brussel Mobiliteit Live API, Open-Meteo Weer en Gemini Flash. Stel vragen over fietstellingen of route-analyses!',
  gracqPlaceholderChat: 'Vraag aan Gracq...',
  gracqPlaceholderImage: 'Beschrijf de te genereren afbeelding...',
  gracqPlaceholderMap: 'Vraag over een locatie...',
  gracqSampleImagePrompt: 'Een futuristische fiets in Brussel...',
  gracqSampleMapPrompt: 'Waar is de dichtstbijzijnde fietsenmaker bij de Grote Markt?',
  gracqImagePromptPrefix: 'Genereer afbeelding: {prompt}',
  gracqImageFailed: 'Afbeelding genereren mislukt.',
  gracqGeneratedImageAlt: 'Gegenereerde afbeelding',
  gracqMapQueryPrefix: 'Kaartvraag: {prompt}',
  gracqMapSourcesHeading: 'Bronnen:',
  gracqThinking: 'Bezig met denken...',
  gracqError: 'Fout bij verbinden met Gracq.',
  gracqSendAria: 'Verzenden',
  mapsGrounding: 'Maps-verankering',
  generateImage: 'Afbeelding genereren',
  closePanel: 'Paneel sluiten',
  connectVoice: 'Spraak verbinden',
  speakToGracq: 'Spreek met Gracq',
  stopRecording: 'Opname stoppen',
  voiceReconnecting: 'Spraak opnieuw verbinden...',
  voiceSpeaking: 'Gracq spreekt...',
  voiceListeningWorklet: 'Luisteren (AudioWorklet)',
  voiceListeningPcm: 'Luisteren (PCM)',
  voiceConnected: 'Spraak 2.0 verbonden',
  voiceMuteBtn: 'Dempen',
  voiceDisconnectBtn: 'Verbreken',

  // Info Modal & Footer
  infoModalTitle: 'Gegevensbronnen & API-links',
  infoModalDesc:
    'Brussels Big Bike Counter biedt realtime fietsstatistieken en vergelijkende analyses op basis van officiële open data.',
  infoBikeBrussels: 'Officieel Bike Brussels-portaal (bike.brussels)',
  infoBikeBrusselsSub: 'Officiële Brusselse fietsinfrastructuur & gewestelijke strategie',
  infoSwagger: 'Interactieve Swagger API-documentatie (/docs)',
  infoSwaggerSub: 'Volledige OpenAPI 3.0-specificaties voor Mobility API & proxyroutes',
  infoMobility: 'Brussel Mobiliteit Open Data',
  infoMobilitySub: 'Officiële realtime fietstel-API',
  infoLab: 'Brussels Bike Counters (Lab)',
  infoLabSub: 'Oorspronkelijk projectontwerp door @benbaudart',
  footerLive: 'Live (10s)',
  footerStreamOff: 'Stream uit',
  footerGitHub: 'GitHub',
  footerMadeWith: 'Gemaakt met ❤️ door',
  footerPrivacy: 'Privacy',
  footerCookies: 'Cookies',
  privacyTitle: 'Privacy & Open Data',
  privacyTelemetry:
    'Live fietstellingen en weersvoorspellingen komen rechtstreeks van Brussel Mobiliteit Open Data en Open-Meteo zonder account of login.',
  privacyAi:
    'Optionele Gracq AI- en spraakvragen worden stateless via Cloud Run naar Gemini doorgestuurd; er worden geen gebruikersprofielen opgeslagen.',
  privacyStorage:
    'Alleen je gekozen taalvoorkeur (fb-bxl-lang) wordt lokaal in je browser bewaard.',
  privacyAnalytics:
    'Optionele privacyvriendelijke GA4-statistieken (nd-analytics.js) draaien zonder advertenties of cross-site tracking en kunnen altijd via Cookies worden beheerd.',
  privacyDataSourcesLink: 'Open Gegevensbronnen & API-links',
  footerBuiltBy: 'Gebouwd met ❤️ door het Agentic Platform Team bij',
  footerCookiePrefs: 'Cookievoorkeuren',
  footerInfo: 'Info',
  footerDeployedTo: 'GEDEPLOYD OP',
  footerAnd: 'EN',

  // MapTab
  mapTitle: 'Corridorkaart 2.0',
  mapStationsCount: '{visible}/{total} Stations',
  mapSubtitle: 'Proportionele drukte-markers met piekhalo’s • Klik op een telpaal om te bekijken of te duelleren',
  mapFlowMetricAria: 'Stroomintensiteitsindicator',
  mapMetricHour: 'Afgelopen uur',
  mapMetricToday: 'Vandaag',
  mapMetricYtd: 'YTD',
  mapStationDuel: 'Stationduel',
  mapCompareMonths: 'Maanden vergelijken',
  mapPrimaryMonthAria: 'Hoofdmaand',
  mapCompareMonthAria: 'Vergelijkingsmaand',
  mapVsLabel: 'vs',
  mapLayerAria: 'Kaartlaagkiezer',
  mapLayerGoogleStreets: 'Google Maps',
  mapLayerGoogleSatellite: 'Satelliet',
  mapLayerOsm: 'OpenStreetMap',
  mapSearchPlaceholder: 'Zoek station-ID, straat, postcode, gemeente...',
  mapSearchAria: 'Zoek Brusselse fietsstations',
  mapClearSearchAria: 'Zoekopdracht wissen',
  mapCommunesBtn: 'Gemeenten',
  mapResetFilters: 'Filters resetten',
  mapEmptyTitle: 'Geen overeenkomende stations',
  mapEmptyDesc: 'Probeer een andere zoekterm, corridor of gemeentefilter.',
  mapFilterCorridorAria: 'Filter op corridor',
  mapAllCorridors: 'Alle corridors ({count})',
  mapFilterCommuneAria: 'Filter op gemeente',
  mapAllCommunes: 'Alle gemeenten',
  mapPopupDelta: 'Verschil:',
  mapPopupHour: 'Uur',
  mapPopupToday: 'Vandaag',
  mapPopupYtd: 'YTD',
  mapPopupAvgSpeed: 'Gem. snelheid:',
  mapPopupInspect: 'Inspecteren',
  mapPopupDuel: 'Duel',
  mapLegendIntensity: 'Intensiteit ({metric}):',
  mapLegendSurge: 'Piekhalo (≥+25%)',
  mapLegendElevated: 'Verhoogd (≥+10%)',
  mapLegendNormal: 'Normale stroom',
  mapLegendQuiet: 'Rustig (≤-20%)',
  mapLegendScaleNote: 'Marker- en halogrootte schalen proportioneel met de live stroom',
  mapTileFallbackNotice: 'Kaarttegelprovider niet beschikbaar — automatisch overgeschakeld naar {provider}.',
  mapDismissNotice: 'Sluiten',

  // StationDuelModal
  duelTitle: 'Rechtstreeks Stationduel',
  duelSubtitle: 'Live stroomverschil, 30-daagse historiekoverslag, snelheid en spitsuur',
  duelCopiedLink: '?compare-link gekopieerd!',
  duelShareLink: 'Deel ?compare={pair}',
  duelCloseAria: 'Stationduel sluiten',
  duelStationALabel: 'Station A (Smaragd)',
  duelStationBLabel: 'Station B (Blauw)',
  duelSelectStationAAria: 'Selecteer station A',
  duelSelectStationBAria: 'Selecteer station B',
  duelSwapAria: 'Wissel Station A en Station B',
  duelSwapTitle: 'Stations wisselen',
  duelTodayFlow: 'Verkeer vandaag',
  duelPastHourFlow: 'Stroom afgelopen uur',
  duelYtdCumulative: 'Jaarcumulatief (YTD)',
  duelBikesPerHourUnit: 'fietsen/u',
  duelLiveDelta: 'Live verschil (A − B)',
  duelCombinedShare: '{id}: {pct}% van gecombineerde dagstroom',
  duelHistoryTitle: '30-daagse dubbele historische grafiek',
  duelPerDaySuffix: '/d',
  duelLoadingHistory: '30-daagse vergelijkingsdata laden voor {stationA} vs {stationB}...',
  duelSpeedShowdown: 'Snelheidsduel',
  duelPeakHourShowdown: 'Spitsuurduel',
  duelPeakDayBaseline: 'Piekdag-referentie',
  duelTie: 'Gelijkspel',
  duelWinner: 'Winnaar: {id}',
  duelInspectStation: 'Inspecteer {id}',
  duelPerHourUnit: '/u',

  // AnalyticsTab
  analyticsBadge: 'Interactieve Analyseverkenner',
  analyticsVerifiedAsOf: 'Geverifieerde officiële totalen • Stand op {date}',
  analyticsMainTitle: 'Meerjarige fietsgroei & geaggregeerde statistieken in Brussel',
  analyticsMainSubtitle:
    'Historische cumulatieve fietsontwikkeling (2018-2026) — de 12 maandtotalen tellen exact op tot het jaartotaal',
  analyticsYtdLabel: '2026 YTD ({range})',
  analyticsYtdBreakdown: 'Geverifieerde maandtotalen + lopende maand',
  analyticsProjTitle: 'Jaarprognose 2026',
  analyticsProjSub: '+0,5% vs recordjaar 2025 (13,45M)',
  analyticsCompareYears: 'Jaren vergelijken:',
  analyticsCurrentYearTag: '(Huidig)',
  analyticsExportCsv: 'Exporteer CSV 2019–2026',
  analyticsExportedCsv: 'CSV 2019–2026 geëxporteerd',
  analyticsLiveCountersCsv: 'Live tellers CSV',
  analyticsAnnualTotalRow: 'Jaartotaal',
  analyticsPanel1Title: 'Geaggregeerde stationstatistieken (Puntenweergave)',
  analyticsPanel1Subtitle: 'Vergelijkende maandvolumes van 2019 tot 2026 ({range} 2026 live verrekend)',
  analyticsUpcomingMonth: 'Komende maand',
  analyticsMtdTooltip: '{count} fietsen (MTD • Volledig {month}-tempo: {pace})',
  analyticsPanel2Title: 'Maandelijkse vergelijking fietsvolume (Per maand)',
  analyticsPanel2Subtitle: 'Geaggregeerde maandtellingen 2019–2026 (Jan–Aug afgerond + Sep MTD)',
  analyticsPanel3Title: 'Jaartotalen (Per jaar)',
  analyticsPanel3Subtitle: 'Totalen per jaar (2018 - 2026 YTD + jaarprognose)',
  analyticsRecordedTotalYtd: 'Geregistreerd totaal / YTD',
  analyticsProjectedRemaining: 'Verwacht resterend (Sep–Dec)',
  analyticsRecord2025: 'Record 2025:',
  analyticsProjShort: 'Prog.:',
  analyticsPanel4Title: 'Verdeling per fietscorridor',
  analyticsPanel4Subtitle: 'Regionaal fietsaandeel over de 6 Brusselse hoofdcorridors ({count} fietsen/dag)',
  analyticsRegionalShareTooltip: 'Regionaal aandeel',
  analyticsBikesPerDay: '{count} fietsen/dag',
  analyticsStationsRatio: '{active}/{total} stations',
  analyticsPanel5Title: 'Weekdag vs Weekend pendelprofiel',
  analyticsPanel5SubDaily: 'Ma–vr woon-werkpiek vs za–zo vrijetijdsbasis',
  analyticsPanel5SubHourly: 'Bimodale spits 08:30 / 17:30 op weekdagen vs middagpiek in het weekend',
  analyticsDailyProfileBtn: 'Dagprofiel',
  analyticsHourlyCurveBtn: 'Uurcurve',
  analyticsWeekendLeisureAvg: 'Weekend vrijetijdsgem.',
  analyticsWeekdayCommuterAvg: 'Weekdag pendelgem.',
  analyticsWeekdayCommuterShort: 'Weekdag pendelaar',
  analyticsWeekendLeisureShort: 'Weekend vrije tijd',
  analyticsWeekdayAvgLabel: 'Weekdaggem.',
  analyticsWeekendAvgLabel: 'Weekendgem.',
  analyticsCommuterIndexLabel: 'Pendelindex',
  analyticsOfWeeklyFlow: '{pct}% van weekstroom',
  analyticsLeisureShare: '{pct}% vrijetijdsaandeel',
  analyticsRatioUnit: '{ratio}× ratio',
  analyticsPeakDayLabel: 'Piek: {day} ({count})',
  analyticsPanel6Title: 'Dagrecords (Podium van de telpalen)',
  analyticsPanel6Subtitle: 'Hoogste dagvolumes ooit geregistreerd in Brussel',
  analyticsRecordCountTooltip: 'Recordaantal',
  analyticsPanel7Title: 'Stationisolator & Foto-inspectie',
  analyticsPanel7Subtitle: 'Realtime sensordata + 30-daagse historiek per telpaal',
  analyticsLiveBackfillBadge: 'LIVE + HISTORIEK',
  analyticsAverageSpeed: 'Gemiddelde snelheid:',
  analyticsLiveTodayCount: 'Live telling vandaag',
  analyticsBackfillAvg30d: '30-daags gemiddelde',
  analyticsTotal30d: '30d totaal: {count}',
  analyticsBestDay30d: 'Beste dag (30d)',
  analyticsPerDayUnit: 'fietsen/dag',
  analyticsTempSimTitle: 'Temperatuur- & Hittegolfsimulator',
  analyticsTempSimSubtitle: 'Simuleer fietstrendverschuivingen op basis van temperatuur (°C)',
  analyticsTempShift: 'Verschuiving: {pct}',
  analyticsSimulatedTempLabel: 'Gesimuleerde temperatuur: {temp}°C',
  analyticsTempRange: 'Bereik: -15°C tot +55°C',
  tempBadgeFreezing: 'Vrieskou ({temp}°C) — Gladheidsrisico & sterke daling',
  tempBadgeCold: 'Koud & Fris — Winterse pendeldaling',
  tempBadgeMild: 'Mild & Fris — Groeiende fietsstroom',
  tempBadgeOptimal: 'Optimale warmte & zon — Maximaal fietscomfort',
  tempBadgeSummer: 'Zomers zonnig — Hoog pendelvolume',
  tempBadgeHot: 'Hete zomerdag (≤37°C) — Hoog volume blijft behouden',
  tempBadgeHeatwave: 'Hittegolfwaarschuwing (>37°C) — Fietsvolume begint te dalen',
  tempBadgeExtremeHeat: 'Gevaarlijke extreme hitte (43°C+) — Scherpe daling door hitterisico',

  // CounterDetails
  counterSelectAria: 'Selecteer een fietstelstation',
  counterCompareStation: 'Vergelijk station',
  counterMapsBtn: 'Openen in Google Maps',
  counterCloseAria: 'Stationdetails sluiten',
  counterStationPhoto: 'Stationfoto',
  counterTodayTotal: 'Totaal vandaag',
  counterTodaySub: 'Fietsen geteld vandaag',
  counterPastHour: 'Afgelopen uur',
  counterPastHourSub: 'Fietsen afgelopen uur',
  counterAvgSpeed: 'Gem. fietssnelheid',
  counterMobilitySensor: 'Mobiliteit API-sensor',
  counterPeakHour: 'Spitsuur',
  counterDailyMaxFlow: 'Dagelijkse piekstroom',
  counterRecordsPodium: 'Podium tellerrecords',
  counterBestDay: 'Beste dag',
  counterBestMonth: 'Beste maand',
  counterPeriodTotal: 'Periodetotaal',
  counterSelectedQuery: 'Geselecteerde periode',
  counterPeakBaseline: 'Piekreferentie',
  counterSelectedPeriod: 'Gekozen periode',
  counterBackfillTitle: 'Historische detailquery',
  counterLast7d: 'Laatste 7D',
  counterLast30d: 'Laatste 30D',
  counterLast90d: 'Laatste 90D',
  counterDownloadCsvAria: 'Download CSV voor {id}',
  counterCsvBtn: 'CSV',
  counterLoadingHistory: '15-minuten datasets ophalen via Brussel Mobiliteit API...',
  counterDuelBtn: 'Duel',

  // HelpTab
  helpTitle: 'Gebruikersgids — Brussel Fietsteller',
  helpSubtitle:
    'Beheers live fietsteldata, het fietsweerbericht, de interactieve analyseverkenner, Open-Data CSV-exports en Gracq Voice 2.0',
  helpJ1Title: '1. Hoofddashboard & Fietsweer',
  helpJ1B1Title: 'Brussel Totale Stroom:',
  helpJ1B1Body: 'Live cumulatieve tellingen over alle 18 telpalen van Brussel Mobiliteit met automatische cache-fallback.',
  helpJ1B2Title: 'Slim Fietsweer (/api/weather):',
  helpJ1B2Body: 'Open-Meteo 24u-voorspelling met 0–100 fietsbaarheidsscore, beste 2-uursvenster vandaag en uitrustingstips.',
  helpJ1B3Title: 'Stream AAN / UIT:',
  helpJ1B3Body: 'Schakel de realtime 10-seconden stream in of uit (standaard UIT voor FinOps-efficiëntie).',
  helpJ2Title: '2. Interactieve kaart & Corridoroverzicht',
  helpJ2B1Title: 'Kaartpins & Tellerpaneel:',
  helpJ2B1Body: 'Klik op een telpaal voor live data, straatfoto’s en om direct tussen alle 18 stations te schakelen.',
  helpJ2B2Title: '6 Brusselse fietscorridors (/api/corridors):',
  helpJ2B2Body: 'Regionale totalen over Europese Wijk, Kanaal-as, Vijfhoek, Zoniënwoud, Elsene/ULB en Woluwe/Oost.',
  helpJ2B3Title: 'Pendelmomentum & Eco-impact:',
  helpJ2B3Body: 'Seizoensgebonden piekclassificatie plus geschatte gefietste kilometers en vermeden CO₂.',
  helpJ3Title: '3. Interactieve analyseverkenner & CSV-exports',
  helpJ3B1Title: 'Verdeling per corridor:',
  helpJ3B1Body: 'Visuele regionale verdeling en stationdekking over alle 6 Brusselse corridors.',
  helpJ3B2Title: 'Weekdag vs Weekend profiel:',
  helpJ3B2Body: 'Wissel tussen daggemiddelden en de bimodale spitsuurcurve (08:30 / 17:30) versus weekendverkeer.',
  helpJ3B3Title: 'Open-Data CSV-exports:',
  helpJ3B3Body: 'Eén-klik CSV-export 2019–2026 plus live download via /api/export.csv (RFC-4180 & formuleveilig).',
  helpJ4Title: '4. Gracq Voice 2.0, AI-copiloot & Platform-API',
  helpJ4B1Title: 'Gracq Voice 2.0 (WS /live):',
  helpJ4B1Body: 'Naadloze 24kHz PCM-weergave, 16kHz AudioWorklet-microfoonopname (met ScriptProcessor-terugval), directe onderbreking, live transcriptie en goAway-herverbinding.',
  helpJ4B2Title: 'Gracq AI (Gemini Flash):',
  helpJ4B2Body: 'Fietsassistent gebaseerd op live data met FinOps-limieten en 30 minuten responsdeduplicatie.',
  helpJ4B3Title: 'Observabiliteit & OpenAPI (/docs & /api/healthz):',
  helpJ4B3Body: 'Interactieve Swagger 3.0-verkenner met live cachestatus en FinOps-quotaoverzicht.',
  helpEndpointsTitle: 'Open databronnen & Platform-endpoints',
  helpEpBikeBrussels: 'Bike Brussels (bike.brussels)',
  helpEpMobility: 'Brussel Mobiliteit Open Data',
  helpEpLiveCsv: 'Live tellers CSV (/api/export.csv)',
  helpEpHealthz: 'Platformstatus (/api/healthz)',
  helpEpCorridors: 'Corridortotalen (/api/corridors)',
  helpEpWeather: 'Fietsweer (/api/weather)',
  helpEpLab: 'Brussel Fietstellers (Ben Baudart)',
  helpEpSwagger: 'Swagger API-docs (/docs)',

  // DocsTab
  docsTitle: 'Brussel Mobiliteit Open Data & Platform-API (/docs)',
  docsSubtitle:
    'Interactieve OpenAPI 3.0-specificatie voor fietstellers, fietsweer, corridors, CSV-exports, status/FinOps en Gracq Voice 2.0',
  docsLiveCsvBtn: 'Live CSV (/api/export.csv)',
  docsOpenApiBtn: 'Download openapi.json',
  docsBadgeWave2: 'Fase 2',
  docsBadgeOpenData: 'Open Data',
  docsBadgeOps: 'Ops',
  docsBadgeAnalytics: 'Analyse',
  docsBadgeVoice2: 'Spraak 2.0',
  docsEpWeatherSummary: 'Open-Meteo live weer, 0–100 Brusselse fietsbaarheidsscore, beste 2-uursvenster en 24u-voorspelling',
  docsEpCorridorsSummary: 'Live regionale bundeling over 6 corridors (Europese Wijk, Kanaal, Vijfhoek, Zoniënwoud, Elsene/ULB, Woluwe)',
  docsEpExportCsvSummary: 'RFC-4180 live teller CSV-export met snelheidslimiet en bescherming tegen formule-injectie',
  docsEpHealthzSummary: 'Servicestatus, uptime, cachestatus voor tellers/weer en dagelijkse FinOps LLM-quota',
  docsEpAggregatedSummary: '6-uurs SWR-verrekende maandreeksen 2018–2026, jaartotalen en weekdag-/weekendgemiddelden',
  docsEpLiveVoiceSummary: 'Gracq Voice 2.0 — 16kHz AudioWorklet PCM-invoer, naadloze 24kHz PCM-uitvoer, onderbreking, live transcriptie en goAway-herverbinding',
  mapSkipToStations: 'Sla interactieve kaart over naar toegankelijke stationslijst',
  mapAccessibleStationsAria: 'Toegankelijke stationslijst',
  mapStationQuickJump: 'Open stationdetails',
  docsServerSelectAria: 'Selecteer API-server',
  a11yChartDataSummary: 'Toegankelijke gegevenstabel',
  a11yMonthColumn: 'Maand',
  a11yDateColumn: 'Datum',
  a11yCountColumn: 'Fietsen',
  a11yCorridorColumn: 'Corridor',
  a11yShareColumn: 'Regionaal aandeel',
  a11yWeekdayColumn: 'Weekdag',
  a11yWeekendColumn: 'Weekend',
  errorBoundaryTitle: 'Er is iets misgegaan',
  errorBoundaryDescription: 'Deze weergave kan momenteel niet worden geladen. U kunt opnieuw proberen of de pagina vernieuwen.',
  errorBoundaryRetry: 'Opnieuw proberen',
  errorBoundaryReload: 'Pagina vernieuwen',
};

export const TRANSLATIONS: Record<SupportedLang, Record<TranslationKey, string>> = {
  en: EN_TRANSLATIONS,
  fr: FR_TRANSLATIONS,
  nl: NL_TRANSLATIONS,
};

const BCP47_BASE_RE = /^(en|fr|nl)$/;
const BCP47_SUBTAG_RE = /^[a-z0-9]{1,8}$/;

function isValidBcp47Tail(subtags: string[]): boolean {
  let inExtension = false;
  let inPrivateUse = false;
  let extHasValue = false;
  const seenExtensions = new Set<string>();
  for (let i = 1; i < subtags.length; i += 1) {
    const tag = subtags[i];
    if (!BCP47_SUBTAG_RE.test(tag)) return false;
    if (inPrivateUse) {
      extHasValue = true;
      continue;
    }
    if (tag.length === 1) {
      if (inExtension && !extHasValue) return false;
      if (tag !== 'x') {
        if (seenExtensions.has(tag)) return false;
        seenExtensions.add(tag);
      }
      inExtension = true;
      inPrivateUse = tag === 'x';
      extHasValue = false;
    } else if (inExtension) {
      extHasValue = true;
    }
  }
  return !inExtension || extHasValue;
}

export function normalizeLang(input: unknown): SupportedLang {
  if (typeof input !== 'string') return DEFAULT_LANG;
  const lowered = input.trim().toLowerCase();
  if (!lowered || lowered.length > 128) return DEFAULT_LANG;
  const parts = lowered.split('-');
  if (!BCP47_BASE_RE.test(parts[0])) return DEFAULT_LANG;
  return isValidBcp47Tail(parts) ? (parts[0] as SupportedLang) : DEFAULT_LANG;
}

function hasOwn(obj: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function resolveLangDict<T>(table: Record<SupportedLang, T>, lang: unknown): T {
  if (typeof lang === 'string' && hasOwn(table, lang)) {
    return table[lang as SupportedLang];
  }
  return table[DEFAULT_LANG];
}

function resolveLocalizedString(
  table: Record<SupportedLang, Record<string, string>>,
  lang: unknown,
  key: unknown,
): string {
  if (typeof key !== 'string') return '';
  const dict = resolveLangDict(table, lang);
  if (hasOwn(dict, key)) {
    const val = dict[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val;
    }
  }
  const fallbackDict = table[DEFAULT_LANG];
  if (hasOwn(fallbackDict, key)) {
    const fallbackVal = fallbackDict[key];
    if (typeof fallbackVal === 'string' && fallbackVal.trim().length > 0) {
      return fallbackVal;
    }
  }
  return key;
}

export function interpolate(
  template: string,
  vars?: Record<string, string | number>,
): string {
  if (typeof template !== 'string') return '';
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return template;
  const cache = new Map<string, string>();
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    let resolved = `{${key}}`;
    try {
      if (hasOwn(vars, key)) {
        const val = vars[key];
        if (
          val !== undefined &&
          val !== null &&
          !(typeof val === 'number' && !Number.isFinite(val)) &&
          typeof val !== 'symbol' &&
          typeof val !== 'object' &&
          typeof val !== 'function'
        ) {
          resolved = String(val);
        }
      }
    } catch {
      resolved = `{${key}}`;
    }
    cache.set(key, resolved);
    return resolved;
  });
}

export function translate(
  lang: SupportedLang,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  const dict = resolveLangDict(TRANSLATIONS, lang);
  const defaultDict = TRANSLATIONS[DEFAULT_LANG];
  let raw: string | undefined;
  if (typeof key === 'string' && hasOwn(dict, key)) {
    const candidate = dict[key];
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      raw = candidate;
    }
  }
  if (raw === undefined && typeof key === 'string' && hasOwn(defaultDict, key)) {
    const fallback = defaultDict[key];
    if (typeof fallback === 'string' && fallback.trim().length > 0) {
      raw = fallback;
    }
  }
  return interpolate(raw ?? (typeof key === 'string' ? key : ''), vars);
}

export function localizeCorridorForLang(lang: SupportedLang, id: string): string {
  return resolveLocalizedString(CORRIDOR_NAMES as Record<SupportedLang, Record<string, string>>, lang, id);
}

export function localizeCommuneForLang(lang: SupportedLang, commune: string): string {
  return resolveLocalizedString(COMMUNE_NAMES, lang, commune);
}

export function localizeDayShortForLang(lang: SupportedLang, dayKey: string): string {
  return resolveLocalizedString(DAY_SHORT_LABELS, lang, dayKey);
}

export function localizeMonthFullForLang(lang: SupportedLang, monthIdx: number): string {
  if (!Number.isInteger(monthIdx) || monthIdx < 0) return '';
  const months = resolveLangDict(MONTH_FULL_LABELS, lang);
  return monthIdx < months.length ? months[monthIdx] : '';
}

export function localizeWeatherConditionForLang(lang: SupportedLang, condition: string): string {
  return resolveLocalizedString(WEATHER_CONDITION_LABELS, lang, condition);
}

export function localizeMomentumForLang(lang: SupportedLang, status: SurgeStatus | string): string {
  const normalizedStatus = typeof status === 'string' ? status.trim().toLowerCase() : '';
  switch (normalizedStatus) {
    case 'surge':
      return translate(lang, 'surgeBadge');
    case 'elevated':
      return translate(lang, 'elevatedBadge');
    case 'quiet':
      return translate(lang, 'quietBadge');
    case 'normal':
    default:
      return translate(lang, 'normalBadge');
  }
}

export function localizeGearTipForLang(lang: SupportedLang, tip: string): string {
  if (typeof tip !== 'string' || !tip) return '';
  const normalizedTip = tip.trim();
  if (!normalizedTip) return '';
  if (lang !== 'fr' && lang !== 'nl') return tip;

  if (normalizedTip.startsWith('Pack a waterproof rain shell')) {
    return lang === 'fr'
      ? 'Prévoyez une veste imperméable et des garde-boue — les pavés mouillés et rails de tram bruxellois exigent une distance de freinage accrue.'
      : 'Neem een waterdicht regenjack en spatborden mee — natte kasseien en tramsporen in Brussel vragen een langere remweg.';
  }

  if (normalizedTip.startsWith('Switch on front and rear bike lights')) {
    return lang === 'fr'
      ? 'Allumez vos feux avant et arrière — visibilité réduite dans les tunnels, trémies et axes pendulaires du soir.'
      : 'Zet je voor- en achterlicht aan — beperkte zichtbaarheid in tunnels, onderdoorgangen en op drukke avondroutes.';
  }

  const windMatch = /^Canal crosswind advisory \(gusts up to (\d+) km\/h\)/i.exec(normalizedTip);
  if (windMatch) {
    const speed = windMatch[1];
    return lang === 'fr'
      ? `Alerte vent latéral sur le Canal (rafales jusqu'à ${speed} km/h) — gardez une prise ferme sur les quais exposés et les ponts de la Petite Ceinture.`
      : `Zijwindwaarschuwing langs het Kanaal (stoten tot ${speed} km/u) — houd je stuur stevig vast op open kanaalkaaien en bruggen van de Kleine Ring.`;
  }

  if (normalizedTip.startsWith('Heat & hydration alert')) {
    return lang === 'fr'
      ? "Alerte chaleur & hydratation (>28°C) — emportez plus d'eau, appliquez de la crème solaire et privilégiez les axes ombragés (Avenue Louise, Bois de la Cambre)."
      : 'Hitte- & hydratatiewaarschuwing (>28°C) — neem extra water mee, smeer zonnecrème en kies schaduwrijke routes zoals Louizalaan of Ter Kamerenbos.';
  }

  if (normalizedTip.startsWith('Wear windproof gloves')) {
    return lang === 'fr'
      ? "Portez des gants coupe-vent et une sous-couche thermique — l'air vif refroidit vite les mains en descente."
      : 'Draag winddichte handschoenen en een thermische onderlaag — frisse rijwind koelt handen snel af bij afdalingen.';
  }

  if (normalizedTip.startsWith('Optimal Brussels cycling kit')) {
    return lang === 'fr'
      ? "Équipement vélo optimal pour Bruxelles — tenue pendulaire classique et lunettes de soleil suffisent aujourd'hui."
      : 'Ideale Brusselse fietsuitrusting — standaard woon-werkuitrusting en een zonnebril zijn perfect voor vandaag.';
  }

  return tip;
}
