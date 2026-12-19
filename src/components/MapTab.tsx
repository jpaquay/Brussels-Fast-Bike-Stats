import React, { useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import { MapPin, Layers, GitCompare, ArrowUpRight } from 'lucide-react';
import { COUNTER_PHOTOS } from '../data/counterPhotos';

interface MapTabProps {
  isDark: boolean;
  cardBgClass: string;
  selectedCounterId?: string;
  onSelectCounter?: (counterId: string, counterMeta?: any) => void;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Custom Leaflet HTML Pin Marker with Station Count Badge & Photo Preview
const createBikeCounterIcon = (counterId: string, value?: string | number, type: 'live' | 'positive' | 'negative' | 'neutral' = 'live', isSelected: boolean = false) => {
  const safeId = escapeHtml(counterId);
  const safeValue = value !== undefined ? escapeHtml(String(value)) : undefined;
  const photoUrl = COUNTER_PHOTOS[counterId]?.photo || '/images/counters/CB1101.jpg';

  let badgeColor = 'bg-[#10b981] text-white'; // Default Emerald Live Count
  if (type === 'positive') badgeColor = 'bg-emerald-600 text-white font-bold';
  if (type === 'negative') badgeColor = 'bg-red-600 text-white font-bold';
  if (type === 'neutral') badgeColor = 'bg-slate-600 text-white';

  const html = `
    <div class="relative group cursor-pointer transition-transform duration-300 ${isSelected ? 'scale-125 z-50' : 'hover:scale-110 z-10'}">
      <div class="w-11 h-11 rounded-full border-2 ${isSelected ? 'border-amber-400 shadow-amber-500/50 shadow-lg' : 'border-white shadow-md'} overflow-hidden bg-slate-900 flex items-center justify-center">
        <img src="${escapeHtml(photoUrl)}" alt="${safeId}" class="w-full h-full object-cover" />
      </div>
      
      ${safeValue !== undefined ? `
        <div class="absolute -bottom-2 -right-2 px-1.5 py-0.5 rounded-full text-[10px] shadow-md whitespace-nowrap font-mono ${badgeColor}">
          ${safeValue}
        </div>
      ` : ''}

      <div class="absolute -top-6 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-black/80 text-white text-[10px] px-2 py-0.5 rounded-md whitespace-nowrap pointer-events-none font-mono">
        ${safeId}
      </div>
    </div>
  `;

  return L.divIcon({
    html: html,
    className: 'custom-bike-counter-marker',
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    popupAnchor: [0, -22]
  });
};

export function MapTab({ isDark, cardBgClass, selectedCounterId, onSelectCounter }: MapTabProps) {
  const nowIso = new Date().toISOString();
  const currentYm = nowIso.slice(0, 7);
  const priorYearYm = `${parseInt(currentYm.slice(0, 4), 10) - 1}-${currentYm.slice(5, 7)}`;

  const [mapStyle, setMapStyle] = useState<'carto' | 'osm' | 'google-streets' | 'google-satellite'>('carto');
  const [isCompareMode, setIsCompareMode] = useState<boolean>(false);
  const [primaryMonth, setPrimaryMonth] = useState<string>(currentYm);
  const [compareMonth, setCompareMonth] = useState<string>(priorYearYm);

  // Hardcoded Brussels Counter Coordinates & Live Counts
  const devices = [
    { id: 'CB1101', geometry: { coordinates: [4.3685, 50.8467] }, properties: { device_name: 'CB1101', road_en: 'Avenue des Arts 26', descr_en: 'Inner Ring Cycle Highway' } },
    { id: 'CB1142', geometry: { coordinates: [4.3792, 50.8436] }, properties: { device_name: 'CB1142', road_en: 'Rue de la Loi 130', descr_en: 'European Quarter Track' } },
    { id: 'CB1143', geometry: { coordinates: [4.3820, 50.8430] }, properties: { device_name: 'CB1143', road_en: 'Rue de la Loi 145', descr_en: 'Schuman Direction' } },
    { id: 'CB2105', geometry: { coordinates: [4.3361, 50.8402] }, properties: { device_name: 'CB2105', road_en: 'Boulevard Poincaré 75', descr_en: 'Gare du Midi Link' } },
    { id: 'CAT17', geometry: { coordinates: [4.3050, 50.8320] }, properties: { device_name: 'CAT17', road_en: 'Quai de Veeweyde 11', descr_en: 'Canal Cycle Express' } },
    { id: 'CB02411', geometry: { coordinates: [4.3710, 50.8870] }, properties: { device_name: 'CB02411', road_en: 'Chaussée de Vilvorde', descr_en: 'North Industrial Track' } },
    { id: 'CB1599', geometry: { coordinates: [4.3810, 50.8120] }, properties: { device_name: 'CB1599', road_en: 'Avenue Franklin Roosevelt 48', descr_en: 'ULB Campus' } },
    { id: 'CB1699', geometry: { coordinates: [4.3750, 50.8160] }, properties: { device_name: 'CB1699', road_en: 'Avenue Franklin Roosevelt 19', descr_en: 'Bois de la Cambre' } },
    { id: 'CEE016', geometry: { coordinates: [4.3850, 50.8240] }, properties: { device_name: 'CEE016', road_en: 'Avenue Général Jacques 210', descr_en: 'Ixelles Ring' } },
    { id: 'CEK049', geometry: { coordinates: [4.3910, 50.8210] }, properties: { device_name: 'CEK049', road_en: 'Boulevard Général Jacques VUB', descr_en: 'Etterbeek Hub' } },
    { id: 'CEK18', geometry: { coordinates: [4.3980, 50.8400] }, properties: { device_name: 'CEK18', road_en: 'Avenue de Tervueren 28', descr_en: 'Cinquantenaire' } },
    { id: 'CEK31', geometry: { coordinates: [4.3880, 50.8380] }, properties: { device_name: 'CEK31', road_en: 'Avenue des Nerviens 135', descr_en: 'Jourdan Link' } },
    { id: 'CEV011', geometry: { coordinates: [4.4090, 50.8710] }, properties: { device_name: 'CEV011', road_en: 'Avenue Léopold III', descr_en: 'NATO Highway' } },
    { id: 'CJE181', geometry: { coordinates: [4.3290, 50.8860] }, properties: { device_name: 'CJE181', road_en: "Avenue de l'Exposition", descr_en: 'Jette Highway' } },
    { id: 'CJM90', geometry: { coordinates: [4.3410, 50.8520] }, properties: { device_name: 'CJM90', road_en: 'Quai des Charbonnages 8', descr_en: 'Molenbeek Canal' } },
    { id: 'CLW239', geometry: { coordinates: [4.4390, 50.8490] }, properties: { device_name: 'CLW239', road_en: 'Boulevard de la Woluwe 34', descr_en: 'Woluwe Shopping' } },
    { id: 'COM205', geometry: { coordinates: [4.4280, 50.8140] }, properties: { device_name: 'COM205', road_en: 'Boulevard du Souverain 213', descr_en: 'Sonian Forest' } },
    { id: 'CVT387', geometry: { coordinates: [4.3180, 50.8010] }, properties: { device_name: 'CVT387', road_en: 'Rue de Hal 164', descr_en: 'Forest Connector' } }
  ];

  const liveData: { [key: string]: any } = {
    CB1101: { day_cnt: 4890, hour_cnt: 540, cnt_time: nowIso },
    CB1142: { day_cnt: 5210, hour_cnt: 610, cnt_time: nowIso },
    CB1143: { day_cnt: 4450, hour_cnt: 490, cnt_time: nowIso },
    CB2105: { day_cnt: 3920, hour_cnt: 430, cnt_time: nowIso },
    CAT17: { day_cnt: 3150, hour_cnt: 380, cnt_time: nowIso },
    CB02411: { day_cnt: 2680, hour_cnt: 310, cnt_time: nowIso },
    CB1599: { day_cnt: 3450, hour_cnt: 410, cnt_time: nowIso },
    CB1699: { day_cnt: 3890, hour_cnt: 460, cnt_time: nowIso },
    CEE016: { day_cnt: 4100, hour_cnt: 520, cnt_time: nowIso },
    CEK049: { day_cnt: 4620, hour_cnt: 580, cnt_time: nowIso },
    CEK18: { day_cnt: 4050, hour_cnt: 490, cnt_time: nowIso },
    CEK31: { day_cnt: 3320, hour_cnt: 390, cnt_time: nowIso },
    CEV011: { day_cnt: 2890, hour_cnt: 330, cnt_time: nowIso },
    CJE181: { day_cnt: 2510, hour_cnt: 290, cnt_time: nowIso },
    CJM90: { day_cnt: 4780, hour_cnt: 570, cnt_time: nowIso },
    CLW239: { day_cnt: 2240, hour_cnt: 270, cnt_time: nowIso },
    COM205: { day_cnt: 2950, hour_cnt: 340, cnt_time: nowIso },
    CVT387: { day_cnt: 2180, hour_cnt: 260, cnt_time: nowIso }
  };

  // Comparative Month Mock Data (Matching bike-count.brussels/map/?month=2026-06&compareTo=2025-06)
  const compareResults: { [key: string]: { current: number; base: number; perc: number; diff: number } } = {
    CB1101: { current: 124500, base: 112000, perc: 11.2, diff: 12500 },
    CB1142: { current: 138200, base: 118000, perc: 17.1, diff: 20200 },
    CB1143: { current: 109400, base: 102000, perc: 7.25, diff: 7400 },
    CB2105: { current: 94800, base: 98000, perc: -3.26, diff: -3200 },
    CAT17: { current: 81200, base: 74000, perc: 9.7, diff: 7200 },
    CB02411: { current: 64500, base: 59000, perc: 9.3, diff: 5500 },
    CB1599: { current: 89100, base: 82000, perc: 8.65, diff: 7100 },
    CB1699: { current: 98400, base: 91000, perc: 8.13, diff: 7400 },
    CEE016: { current: 106000, base: 99000, perc: 7.07, diff: 7000 },
    CEK049: { current: 119500, base: 107000, perc: 11.68, diff: 12500 },
    CEK18: { current: 104200, base: 96000, perc: 8.54, diff: 8200 },
    CEK31: { current: 84100, base: 81000, perc: 3.82, diff: 3100 },
    CEV011: { current: 72300, base: 68000, perc: 6.32, diff: 4300 },
    CJE181: { current: 61800, base: 64000, perc: -3.43, diff: -2200 },
    CJM90: { current: 122000, base: 108000, perc: 12.96, diff: 14000 },
    CLW239: { current: 58900, base: 55000, perc: 7.09, diff: 3900 },
    COM205: { current: 75400, base: 71000, perc: 6.19, diff: 4400 },
    CVT387: { current: 54100, base: 52000, perc: 4.03, diff: 2100 }
  };

  const getTileUrl = () => {
    switch (mapStyle) {
      case 'osm':
        return 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
      case 'google-streets':
        return 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}';
      case 'google-satellite':
        return 'https://mt1.google.com/vt/lyrs=s,h&x={x}&y={y}&z={z}';
      case 'carto':
      default:
        return isDark 
          ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png' 
          : 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
    }
  };

  const getAttribution = () => {
    if (mapStyle === 'osm') {
      return '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
    }
    if (mapStyle.startsWith('google')) {
      return '&copy; Google Maps';
    }
    return '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';
  };

  return (
    <div className={`flex-1 border rounded-3xl p-6 relative overflow-hidden flex flex-col transition-colors ${cardBgClass} min-h-[600px]`}>
      
      {/* Map Controls & Mode Switcher */}
      <div className="flex justify-between items-center mb-4 z-10 flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <MapPin className="text-emerald-500" size={22} /> Brussels Bike Counters Map ({devices.length} Stations)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">Click any pin to view popup summary, then inspect for full station details</p>
        </div>

        <div className="flex items-center gap-2">
          {/* Comparative Month Mode Controls */}
          <div className={`flex items-center gap-2 px-3 py-1 rounded-xl border ${isDark ? 'bg-black/40 border-white/10' : 'bg-slate-100 border-slate-200'}`}>
            <button
              onClick={() => setIsCompareMode(!isCompareMode)}
              className={`px-3 py-1 text-xs font-bold rounded-lg flex items-center gap-1.5 transition-all ${isCompareMode ? 'bg-emerald-500 text-white shadow' : isDark ? 'text-slate-300 hover:text-white' : 'text-slate-700 hover:text-slate-900'}`}
            >
              <GitCompare size={14} /> Compare Months
            </button>

            {isCompareMode && (
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <select
                  value={primaryMonth}
                  onChange={(e) => setPrimaryMonth(e.target.value)}
                  className={`px-2 py-0.5 rounded-md text-xs font-bold outline-none border ${isDark ? 'bg-black/80 border-white/10 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                >
                  {[0, 1, 2, 3, 4, 5].map((offset) => {
                    const d = new Date();
                    d.setMonth(d.getMonth() - offset);
                    const ym = d.toISOString().slice(0, 7);
                    return <option key={ym} value={ym}>{ym}</option>;
                  })}
                </select>
                <span className="text-slate-400">vs</span>
                <select
                  value={compareMonth}
                  onChange={(e) => setCompareMonth(e.target.value)}
                  className={`px-2 py-0.5 rounded-md text-xs font-bold outline-none border ${isDark ? 'bg-black/80 border-white/10 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                >
                  {[12, 13, 14, 24].map((offset) => {
                    const d = new Date();
                    d.setMonth(d.getMonth() - offset);
                    const ym = d.toISOString().slice(0, 7);
                    return <option key={ym} value={ym}>{ym}</option>;
                  })}
                </select>
              </div>
            )}
          </div>

          {/* Map Layer Selector */}
          <div className={`flex items-center gap-1 p-1 rounded-xl border ${isDark ? 'bg-black/40 border-white/10' : 'bg-slate-100 border-slate-200'}`}>
            <Layers size={14} className="ml-2 text-slate-400" />
            <button
              onClick={() => setMapStyle('carto')}
              className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${mapStyle === 'carto' ? 'bg-emerald-500 text-white shadow-sm' : isDark ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-900'}`}
            >
              CARTO Theme
            </button>
            <button
              onClick={() => setMapStyle('osm')}
              className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${mapStyle === 'osm' ? 'bg-blue-600 text-white shadow-sm' : isDark ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-900'}`}
            >
              OpenStreetMap
            </button>
            <button
              onClick={() => setMapStyle('google-streets')}
              className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${mapStyle === 'google-streets' ? 'bg-blue-600 text-white shadow-sm' : isDark ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Google Maps
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Map View with Explicit Height to Prevent Leaflet 0px Height Collapse */}
      <div className="w-full h-[520px] min-h-[500px] rounded-2xl overflow-hidden relative z-0 border border-black/10 shadow-inner">
        <MapContainer center={[50.8467, 4.3525]} zoom={12} style={{ height: '520px', width: '100%' }}>
          <TileLayer
            key={mapStyle + isDark}
            url={getTileUrl()}
            attribution={getAttribution()}
          />
          {devices && devices.map((feat: any) => {
            const counterId = feat.properties?.device_name || feat.id;
            const roadName = feat.properties?.road_en || feat.properties?.road_fr || counterId;
            const liveMetric = liveData[counterId];
            const compMetric = compareResults[counterId];
            const isSelected = selectedCounterId === counterId;

            let markerVal: string | number | undefined = liveMetric?.day_cnt;
            let markerType: 'live' | 'positive' | 'negative' | 'neutral' = 'live';

            if (isCompareMode && compMetric) {
              markerVal = `${compMetric.perc > 0 ? '+' : ''}${compMetric.perc}%`;
              markerType = compMetric.perc > 0 ? 'positive' : compMetric.perc < 0 ? 'negative' : 'neutral';
            }

            return (
              <Marker 
                key={counterId} 
                position={[feat.geometry.coordinates[1], feat.geometry.coordinates[0]]}
                icon={createBikeCounterIcon(counterId, markerVal, markerType, isSelected)}
              >
                <Popup>
                  <div className="p-1 font-sans min-w-[220px]">
                    <div className="flex justify-between items-center">
                      <span className="text-[10px] font-mono uppercase bg-emerald-500/20 text-emerald-600 font-bold px-1.5 py-0.5 rounded">{counterId}</span>
                      {isCompareMode ? (
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${compMetric?.perc && compMetric.perc > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                          {compMetric?.perc > 0 ? `+${compMetric.perc}%` : `${compMetric?.perc}%`}
                        </span>
                      ) : (
                        liveMetric?.cnt_time && <span className="text-[9px] text-slate-400">{liveMetric.cnt_time.slice(11, 16)}</span>
                      )}
                    </div>
                    <h4 className="font-bold text-sm mt-1">{roadName}</h4>
                    <p className="text-xs text-slate-500 mt-0.5">{feat.properties?.descr_en || feat.properties?.descr_fr || 'Brussels Bike Station'}</p>
                    
                    {isCompareMode && compMetric ? (
                      <div className="my-2.5 p-2 bg-slate-50 rounded-lg text-slate-800 border text-xs">
                        <div className="flex justify-between py-0.5">
                          <span className="text-slate-500 font-bold">{primaryMonth}:</span>
                          <span className="font-black text-emerald-600">{compMetric.current.toLocaleString()} bikes</span>
                        </div>
                        <div className="flex justify-between py-0.5">
                          <span className="text-slate-500 font-bold">{compareMonth}:</span>
                          <span className="font-black text-slate-700">{compMetric.base.toLocaleString()} bikes</span>
                        </div>
                        <div className="flex justify-between py-0.5 border-t mt-1 pt-1 font-bold">
                          <span>Difference:</span>
                          <span className={compMetric.diff > 0 ? 'text-emerald-600' : 'text-red-600'}>
                            {compMetric.diff > 0 ? `+${compMetric.diff.toLocaleString()}` : compMetric.diff.toLocaleString()}
                          </span>
                        </div>
                      </div>
                    ) : (
                      liveMetric && (
                        <div className="grid grid-cols-2 gap-2 my-2.5 p-2 bg-slate-50 rounded-lg text-slate-800 border">
                          <div>
                            <p className="text-[9px] uppercase text-slate-400 font-bold">Today</p>
                            <p className="text-sm font-black text-emerald-600">{(liveMetric.day_cnt || 0).toLocaleString()}</p>
                          </div>
                          <div>
                            <p className="text-[9px] uppercase text-slate-400 font-bold">This Hour</p>
                            <p className="text-sm font-black text-blue-600">{(liveMetric.hour_cnt || 0).toLocaleString()}</p>
                          </div>
                        </div>
                      )
                    )}

                    <button
                      onClick={() => {
                        if (onSelectCounter) {
                          onSelectCounter(counterId, feat);
                        }
                      }}
                      className="w-full mt-1 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1 shadow-sm transition-all cursor-pointer"
                    >
                      Inspect Station Details &rarr;
                    </button>
                  </div>
                </Popup>
              </Marker>
            );
          })}
        </MapContainer>
      </div>

    </div>
  );
}
