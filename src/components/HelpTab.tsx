import React from 'react';
import {
  HelpCircle,
  MapPin,
  Calendar,
  CheckCircle,
  CloudSun,
  BookOpen,
  Database,
  ExternalLink,
  Mic,
  Download,
  Activity,
} from 'lucide-react';

export function HelpTab({ isDark, cardBgClass }: { isDark: boolean; cardBgClass: string }) {
  const subTextClass = isDark ? 'text-slate-300' : 'text-slate-700 font-medium';
  const descTextClass = isDark ? 'text-slate-400' : 'text-slate-600 font-medium';

  return (
    <div className={`flex-1 border rounded-3xl p-5 sm:p-8 flex flex-col transition-colors ${cardBgClass} min-h-[600px] overflow-y-auto custom-scrollbar`}>
      {/* Header */}
      <div className="flex items-center gap-3 pb-6 border-b border-slate-500/20">
        <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-600 dark:text-emerald-500 flex items-center justify-center font-bold shrink-0">
          <HelpCircle size={26} />
        </div>
        <div>
          <h2 className="text-xl sm:text-2xl font-black">Brussels Big Bike Counter User Guide</h2>
          <p className={`text-sm mt-0.5 ${descTextClass}`}>
            Master live bicycle counter telemetry, Rideability Weather, Interactive Analytics Explorer, Open-Data CSV exports, and Gracq Voice 2.0
          </p>
        </div>
      </div>

      {/* Core Journeys Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 my-8">

        {/* Journey 1: Main Dashboard & Smart Rideability Weather */}
        <div className={`p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-blue-500/20 text-blue-600 dark:text-blue-400">
              <CloudSun size={18} />
            </div>
            <h3 className="font-bold text-base">1. Main Dashboard & Rideability Weather</h3>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>Brussels Total Flow:</strong> Live cumulative counts across all 18 Brussels Mobility totems with automatic stale-cache resilience.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>Smart Rideability Weather (<code>/api/weather</code>):</strong> Open-Meteo 24h forecast with a 0–100 Rideability Score, Best 2-Hour Ride Window Today, and cyclist gear tips.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>Stream ON / OFF:</strong> Toggle 10-second live streaming polling on or off (OFF by default for FinOps efficiency).</span>
            </li>
          </ul>
        </div>

        {/* Journey 2: Interactive Map & Corridor Intelligence */}
        <div className={`p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-500">
              <MapPin size={18} />
            </div>
            <h3 className="font-bold text-base">2. Interactive Map & Corridor Rollups</h3>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>Map Pins & Counter Drawer:</strong> Click any totem to inspect live telemetry, WebP street photography, and switch directly between all 18 stations.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>6 Brussels Cycling Corridors (<code>/api/corridors</code>):</strong> Aggregated regional rollups across Petite Ceinture, Canal Axis, EU Quarter, Avenue Louise, North, and West corridors.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>Commute Momentum & Eco Impact:</strong> Seasonal surge classification plus estimated kilometres cycled and CO₂ avoided.</span>
            </li>
          </ul>
        </div>

        {/* Journey 3: Interactive Analytics Explorer & CSV Exports */}
        <div className={`p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-amber-500/20 text-amber-600 dark:text-amber-500">
              <Calendar size={18} />
            </div>
            <h3 className="font-bold text-base">3. Interactive Analytics Explorer & CSV Exports</h3>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-amber-500 shrink-0 mt-0.5" />
              <span><strong>Corridor Share Breakdown:</strong> Visual regional share distribution and station coverage across all 6 Brussels corridors.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-amber-500 shrink-0 mt-0.5" />
              <span><strong>Weekday vs Weekend Commuter Signature:</strong> Toggle between daily averages and the bimodal 08:30 / 17:30 weekday rush curve vs. weekend leisure flow.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-amber-500 shrink-0 mt-0.5" />
              <span><strong>Open-Data CSV Exports:</strong> One-click 2019–2026 historical series CSV export plus live telemetry download via <code>/api/export.csv</code> (RFC-4180 & formula-safe).</span>
            </li>
          </ul>
        </div>

        {/* Journey 4: Gracq Voice 2.0, AI Co-Pilot & Platform API */}
        <div className={`p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-purple-500/20 text-purple-600 dark:text-purple-400">
              <Mic size={18} />
            </div>
            <h3 className="font-bold text-base">4. Gracq Voice 2.0, AI Co-Pilot & Platform API</h3>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-purple-500 shrink-0 mt-0.5" />
              <span><strong>Gracq Voice 2.0 (<code>WS /live</code>):</strong> Gapless 24kHz PCM playback queue, off-thread 16kHz AudioWorklet mic capture (with ScriptProcessor fallback), real-time barge-in interruption, live input/output transcripts, and seamless <code>goAway</code> reconnect.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-purple-500 shrink-0 mt-0.5" />
              <span><strong>Gracq AI (Gemini Flash):</strong> Live-data grounded cycling assistant with multi-layer FinOps rate limits and 30-minute response deduplication.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-purple-500 shrink-0 mt-0.5" />
              <span><strong>Observability & OpenAPI (<code>/docs</code> & <code>/api/healthz</code>):</strong> Interactive Swagger 3.0 explorer plus live cache warmth and FinOps quota status.</span>
            </li>
          </ul>
        </div>

      </div>

      {/* Data Sources & Quick Endpoints */}
      <div className={`p-6 rounded-2xl border mt-auto ${isDark ? 'bg-black/30 border-white/10' : 'bg-slate-100 border-slate-200'}`}>
        <h3 className="font-bold text-sm uppercase tracking-wider mb-3 flex items-center gap-2">
          <Database size={16} className="text-emerald-500" /> Open Data Sources & Platform Endpoints
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <a href="https://bike.brussels/" target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-emerald-500 transition-colors font-bold text-slate-800 dark:text-slate-200">
            <span>Bike Brussels (bike.brussels)</span>
            <ExternalLink size={14} className="text-emerald-500 shrink-0" />
          </a>
          <a href="https://data.mobility.brussels/en/info/rt_counting/" target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-emerald-500 transition-colors font-bold text-slate-800 dark:text-slate-200">
            <span>Brussels Mobility Open Data</span>
            <ExternalLink size={14} className="text-emerald-500 shrink-0" />
          </a>
          <a href="/api/export.csv" download="brussels-bike-counters-live.csv" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-emerald-500 transition-colors font-bold text-emerald-700 dark:text-emerald-400">
            <span>Live Counters CSV (/api/export.csv)</span>
            <Download size={14} className="text-emerald-500 shrink-0" />
          </a>
          <a href="/api/healthz" target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-cyan-500 transition-colors font-bold text-cyan-700 dark:text-cyan-400">
            <span>Platform Health (/api/healthz)</span>
            <Activity size={14} className="text-cyan-500 shrink-0" />
          </a>
          <a href="/api/corridors" target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-blue-500 transition-colors font-bold text-blue-700 dark:text-blue-400">
            <span>Corridor Rollups (/api/corridors)</span>
            <ExternalLink size={14} className="text-blue-500 shrink-0" />
          </a>
          <a href="/api/weather" target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-amber-500 transition-colors font-bold text-amber-700 dark:text-amber-400">
            <span>Rideability Weather (/api/weather)</span>
            <CloudSun size={14} className="text-amber-500 shrink-0" />
          </a>
          <a href="https://johndoe.be/lab/bbc/" target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-emerald-500 transition-colors font-bold text-slate-800 dark:text-slate-200">
            <span>Ben Baudart Brussels Counters</span>
            <ExternalLink size={14} className="text-emerald-500 shrink-0" />
          </a>
          <a href="/docs" target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-blue-500 transition-colors font-bold text-blue-700 dark:text-blue-400">
            <span>Swagger API Docs (/docs)</span>
            <BookOpen size={14} className="text-blue-500 shrink-0" />
          </a>
        </div>
      </div>

    </div>
  );
}
