import React from 'react';
import { HelpCircle, MapPin, Calendar, CheckCircle, CloudSun, BookOpen, Database, ExternalLink } from 'lucide-react';

export function HelpTab({ isDark, cardBgClass }: { isDark: boolean; cardBgClass: string }) {
  const subTextClass = isDark ? 'text-slate-300' : 'text-slate-700 font-medium';
  const descTextClass = isDark ? 'text-slate-400' : 'text-slate-600 font-medium';

  return (
    <div className={`flex-1 border rounded-3xl p-8 flex flex-col transition-colors ${cardBgClass} min-h-[600px] overflow-y-auto custom-scrollbar`}>
      {/* Header */}
      <div className="flex items-center gap-3 pb-6 border-b border-slate-500/20">
        <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-600 dark:text-emerald-500 flex items-center justify-center font-bold">
          <HelpCircle size={26} />
        </div>
        <div>
          <h2 className="text-2xl font-black">Brussels Big Bike Counter User Guide</h2>
          <p className={`text-sm mt-0.5 ${descTextClass}`}>Master the live bicycle count tracking system, real weather integration, analytics, and Gracq AI assistant</p>
        </div>
      </div>

      {/* Core Journeys Grid */}
      <div className="grid grid-cols-2 gap-6 my-8">
        
        {/* Journey 1: Main Dashboard & Live Weather */}
        <div className={`p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-blue-500/20 text-blue-600 dark:text-blue-400">
              <CloudSun size={18} />
            </div>
            <h3 className="font-bold text-base">1. Main Dashboard & Live Brussels Weather</h3>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>Brussels Total Flow:</strong> Live cumulative count for the 2026 season across all 18 counter stations.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>Open-Meteo Live Weather:</strong> Real-time temperature (°C), humidity, wind speed, and weather-driven cycling flow impact.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>Stream ON / OFF:</strong> Toggle 10-second real-time streaming polling on or off (OFF by default for cost efficiency).</span>
            </li>
          </ul>
        </div>

        {/* Journey 2: Interactive Map & Counter Drawer */}
        <div className={`p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-500">
              <MapPin size={18} />
            </div>
            <h3 className="font-bold text-base">2. Interactive Map & Info Box Drawer</h3>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>Map Marker Popups:</strong> Click map pins to view location popups, then inspect station details in a full modal drawer.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>Drawer Counter Switcher:</strong> Switch directly between any of the 18 station counters inside the open Info Box without closing it.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-emerald-500 shrink-0 mt-0.5" />
              <span><strong>Original WebP Pictures:</strong> High-resolution WebP photographs for every counter station with Google Maps deep links.</span>
            </li>
          </ul>
        </div>

        {/* Journey 3: Analytics & Multi-Year Cumulative Growth */}
        <div className={`p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-amber-500/20 text-amber-600 dark:text-amber-500">
              <Calendar size={18} />
            </div>
            <h3 className="font-bold text-base">3. Multi-Year Cumulative Growth & Heatwave Simulator</h3>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-amber-500 shrink-0 mt-0.5" />
              <span><strong>Multi-Year Season Curves (2019-2026):</strong> Compare month-by-month cumulative volume growth curves across all Brussels counters.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-amber-500 shrink-0 mt-0.5" />
              <span><strong>Station Isolator:</strong> Isolate specific counter trajectories side-by-side with peak hour metrics.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-amber-500 shrink-0 mt-0.5" />
              <span><strong>Heatwave Sensitivity Simulator:</strong> Simulate biking volume drops during extreme 27°C-37°C+ heatwaves.</span>
            </li>
          </ul>
        </div>

        {/* Journey 4: Swagger API & Gracq AI */}
        <div className={`p-6 rounded-2xl border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-slate-200 shadow-sm'}`}>
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 rounded-lg bg-purple-500/20 text-purple-600 dark:text-purple-400">
              <BookOpen size={18} />
            </div>
            <h3 className="font-bold text-base">4. Interactive Swagger API (/docs) & Gracq AI</h3>
          </div>
          <ul className={`space-y-2.5 text-xs ${subTextClass}`}>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-purple-500 shrink-0 mt-0.5" />
              <span><strong>Swagger UI (/docs):</strong> Access dark/light interactive OpenAPI 3.0 specs pointing directly to official Brussels Mobility API.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle size={14} className="text-purple-500 shrink-0 mt-0.5" />
              <span><strong>Gracq AI (Gemini 3.8 Flash):</strong> Cost-optimized text-only conversational AI co-pilot operating in low thinking mode with multi-layer anti-abuse surge protection.</span>
            </li>
          </ul>
        </div>

      </div>

      {/* Data Sources & Attributions */}
      <div className={`p-6 rounded-2xl border mt-auto ${isDark ? 'bg-black/30 border-white/10' : 'bg-slate-100 border-slate-200'}`}>
        <h3 className="font-bold text-sm uppercase tracking-wider mb-3 flex items-center gap-2">
          <Database size={16} className="text-emerald-500" /> Open Data Sources & Official Links
        </h3>
        <div className="grid grid-cols-4 gap-3 text-xs">
          <a href="https://bike.brussels/" target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-emerald-500 transition-colors font-bold text-slate-800 dark:text-slate-200">
            <span>Bike Brussels (bike.brussels)</span>
            <ExternalLink size={14} className="text-emerald-500" />
          </a>
          <a href="https://data.mobility.brussels/en/info/rt_counting/" target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-emerald-500 transition-colors font-bold text-slate-800 dark:text-slate-200">
            <span>Brussels Mobility Open Data</span>
            <ExternalLink size={14} className="text-emerald-500" />
          </a>
          <a href="https://johndoe.be/lab/bbc/" target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-emerald-500 transition-colors font-bold text-slate-800 dark:text-slate-200">
            <span>Ben Baudart Brussels Counters</span>
            <ExternalLink size={14} className="text-emerald-500" />
          </a>
          <a href="/docs" target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 rounded-xl border bg-white dark:bg-black/20 hover:border-blue-500 transition-colors font-bold text-blue-700 dark:text-blue-400">
            <span>Swagger API Docs (/docs)</span>
            <BookOpen size={14} className="text-blue-500" />
          </a>
        </div>
      </div>

    </div>
  );
}
