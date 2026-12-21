export type SupportedLang = 'en' | 'fr' | 'nl';

export const SUPPORTED_LANGS: readonly SupportedLang[] = ['en', 'fr', 'nl'] as const;
export const DEFAULT_LANG: SupportedLang = 'en';
export const LANG_STORAGE_KEY = 'fb-bxl-lang';

export const LANG_LOCALES: Record<SupportedLang, string> = {
  en: 'en-GB',
  fr: 'fr-BE',
  nl: 'nl-BE',
};

export const LANG_LABELS: Record<SupportedLang, { short: string; native: string }> = {
  en: { short: 'EN', native: 'English' },
  fr: { short: 'FR', native: 'Français' },
  nl: { short: 'NL', native: 'Nederlands' },
};

export const MONTH_LABELS: Record<SupportedLang, readonly string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  fr: ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'],
  nl: ['Jan', 'Feb', 'Mrt', 'Apr', 'Mei', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dec'],
};

const EN_TRANSLATIONS = {
  // Header & Navigation
  appTitle: 'Brussels Big Bike Counter',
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
  staleDataOffline: 'You appear to be offline — displaying cached Brussels cycling telemetry.',
  staleDataRetry: 'Retry Live Sync',

  // Hero & Dashboard
  totalFlowLabel: 'Brussels Total Flow • 2026 YTD (Jan–{month} {day})',
  counterActiveLabel: 'Counter {id} Active (2026 YTD)',
  liveStreamActive: 'Live 10s Stream Active',
  liveStreamOff: 'Live Stream Off',
  todayLive: 'Today Live: +{count} bikes',
  pastHour: 'Past Hour: +{count}/h',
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

  // RideabilityCard
  rideabilityBadge: 'Brussels Smart Rideability',
  rideabilityScoreLabel: 'Rideability',
  tierOptimal: 'Optimal',
  tierGood: 'Good',
  tierBreezyDamp: 'Breezy / Damp',
  tierChallenging: 'Challenging',
  bestRideWindow: 'Best 2-Hour Ride Window Today',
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

  // Gracq AI Drawer
  gracqSubtitle: 'Gemini Flash (Low Thinking • Surge-Shielded)',
  gracqWelcome:
    'Hello! Connected to Brussels Mobility Live API, Open-Meteo Weather, and Gemini Flash. Ask me anything about bike counts or route analytics!',
  gracqPlaceholderChat: 'Ask Gracq...',
  gracqPlaceholderImage: 'Describe image to generate...',
  gracqPlaceholderMap: 'Ask about a location...',
  gracqThinking: 'Thinking...',
  gracqError: 'Error connecting to Gracq.',
  mapsGrounding: 'Maps Grounding',
  generateImage: 'Generate Image',
  closePanel: 'Close Panel',
  connectVoice: 'Connect Voice',
  speakToGracq: 'Speak to Gracq',
  stopRecording: 'Stop Recording',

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
  footerBuiltBy: 'Built with ❤️ by the Agentic Platform Team at',
  footerInfo: 'Info',
  footerDeployedTo: 'DEPLOYED TO',
  footerAnd: 'AND',
} as const;

export type TranslationKey = keyof typeof EN_TRANSLATIONS;

const FR_TRANSLATIONS: Record<TranslationKey, string> = {
  // Header & Navigation
  appTitle: 'Compteur Vélo Bruxelles',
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
  staleDataOffline: 'Vous semblez hors ligne — affichage des données cyclables bruxelloises en cache.',
  staleDataRetry: 'Réessayer',

  // Hero & Dashboard
  totalFlowLabel: 'Flux total Bruxelles • 2026 Cumul (Jan–{month} {day})',
  counterActiveLabel: 'Compteur {id} actif (2026 Cumul)',
  liveStreamActive: 'Flux temps réel 10s actif',
  liveStreamOff: 'Flux temps réel arrêté',
  todayLive: "Aujourd'hui : +{count} vélos",
  pastHour: 'Dernière heure : +{count}/h',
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

  // RideabilityCard
  rideabilityBadge: 'Indice Cyclabilité Bruxelles',
  rideabilityScoreLabel: 'Cyclabilité',
  tierOptimal: 'Optimal',
  tierGood: 'Bon',
  tierBreezyDamp: 'Venteux / Humide',
  tierChallenging: 'Difficile',
  bestRideWindow: "Meilleur créneau vélo (2h) aujourd'hui",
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

  // Gracq AI Drawer
  gracqSubtitle: 'Gemini Flash (Réflexion rapide • Protégé)',
  gracqWelcome:
    "Bonjour ! Connecté à l'API Bruxelles Mobilité, à la météo Open-Meteo et à Gemini Flash. Posez vos questions sur les compteurs vélo ou les itinéraires !",
  gracqPlaceholderChat: 'Demander à Gracq...',
  gracqPlaceholderImage: "Décrire l'image à générer...",
  gracqPlaceholderMap: 'Poser une question sur un lieu...',
  gracqThinking: 'Réflexion...',
  gracqError: 'Erreur de connexion à Gracq.',
  mapsGrounding: 'Ancrage Maps',
  generateImage: 'Générer une image',
  closePanel: 'Fermer le panneau',
  connectVoice: 'Activer la voix',
  speakToGracq: 'Parler à Gracq',
  stopRecording: "Arrêter l'enregistrement",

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
  footerBuiltBy: "Conçu avec ❤️ par l'équipe Agentic Platform chez",
  footerInfo: 'Infos',
  footerDeployedTo: 'DÉPLOYÉ SUR',
  footerAnd: 'ET',
};

const NL_TRANSLATIONS: Record<TranslationKey, string> = {
  // Header & Navigation
  appTitle: 'Brussel Fietsteller',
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
  staleDataOffline: 'Je lijkt offline — gecachte Brusselse fietsgegevens worden getoond.',
  staleDataRetry: 'Opnieuw proberen',

  // Hero & Dashboard
  totalFlowLabel: 'Brussel Totale Stroom • 2026 YTD (Jan–{month} {day})',
  counterActiveLabel: 'Teller {id} actief (2026 YTD)',
  liveStreamActive: 'Live 10s-stream actief',
  liveStreamOff: 'Live stream uit',
  todayLive: 'Vandaag live: +{count} fietsen',
  pastHour: 'Afgelopen uur: +{count}/u',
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

  // RideabilityCard
  rideabilityBadge: 'Brussel Fietsbaarheid',
  rideabilityScoreLabel: 'Fietsbaarheid',
  tierOptimal: 'Optimaal',
  tierGood: 'Goed',
  tierBreezyDamp: 'Winderig / Vochtig',
  tierChallenging: 'Uitdagend',
  bestRideWindow: 'Beste fietsvenster (2u) vandaag',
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

  // Gracq AI Drawer
  gracqSubtitle: 'Gemini Flash (Snel denken • Beveiligd)',
  gracqWelcome:
    'Hallo! Verbonden met Brussel Mobiliteit Live API, Open-Meteo Weer en Gemini Flash. Stel vragen over fietstellingen of route-analyses!',
  gracqPlaceholderChat: 'Vraag aan Gracq...',
  gracqPlaceholderImage: 'Beschrijf de te genereren afbeelding...',
  gracqPlaceholderMap: 'Vraag over een locatie...',
  gracqThinking: 'Bezig met denken...',
  gracqError: 'Fout bij verbinden met Gracq.',
  mapsGrounding: 'Maps-verankering',
  generateImage: 'Afbeelding genereren',
  closePanel: 'Paneel sluiten',
  connectVoice: 'Spraak verbinden',
  speakToGracq: 'Spreek met Gracq',
  stopRecording: 'Opname stoppen',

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
  footerBuiltBy: 'Gebouwd met ❤️ door het Agentic Platform Team bij',
  footerInfo: 'Info',
  footerDeployedTo: 'GEDEPLOYD OP',
  footerAnd: 'EN',
};

export const TRANSLATIONS: Record<SupportedLang, Record<TranslationKey, string>> = {
  en: EN_TRANSLATIONS,
  fr: FR_TRANSLATIONS,
  nl: NL_TRANSLATIONS,
};

export function normalizeLang(input: unknown): SupportedLang {
  if (typeof input !== 'string') return DEFAULT_LANG;
  const lowered = input.trim().toLowerCase();
  if (lowered === 'fr' || lowered.startsWith('fr-')) return 'fr';
  if (lowered === 'nl' || lowered.startsWith('nl-')) return 'nl';
  if (lowered === 'en' || lowered.startsWith('en-')) return 'en';
  return DEFAULT_LANG;
}

export function interpolate(
  template: string,
  vars?: Record<string, string | number>,
): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const val = vars[key];
    return val !== undefined ? String(val) : `{${key}}`;
  });
}

export function translate(
  lang: SupportedLang,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  const dict = TRANSLATIONS[lang] ?? TRANSLATIONS[DEFAULT_LANG];
  const raw = dict[key] ?? TRANSLATIONS[DEFAULT_LANG][key] ?? key;
  return interpolate(raw, vars);
}
