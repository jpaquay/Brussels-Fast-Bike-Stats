import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Download,
  Copy,
  Check,
  Share2,
  FileSpreadsheet,
  FileJson,
  ExternalLink,
} from 'lucide-react';
import type { BrusselsWeatherReport } from '../services/weatherEngine';
import type { CorridorIntelligenceReport } from '../types';
import {
  formatCorridorReportAsCsv,
  formatCorridorReportAsJson,
} from '../services/corridorIntelligence';
import { useI18n } from '../i18n/useI18n';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { trackEvent } from '../services/analytics';
import { isAbortError } from '../services/fetchWithRetry';

export interface ShareSnapshotModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark: boolean;
  ytdTotal: number;
  todayTotal: number;
  hourTotal: number;
  weather: BrusselsWeatherReport | null;
  corridorReport: CorridorIntelligenceReport;
  selectedStationId?: string;
}

function safeNonNegative(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return value <= 0 ? 0 : value;
}

function fallbackExecCopy(text: string): boolean {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return false;
  }
  const prevFocused = (document.activeElement ?? null) as (HTMLElement & { isConnected?: boolean }) | null;
  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.setAttribute('aria-hidden', 'true');
    textarea.setAttribute('tabindex', '-1');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select?.();
    textarea.setSelectionRange?.(0, text.length);
    const exec = (document as Document & { execCommand?: (cmd: string) => boolean }).execCommand;
    return typeof exec === 'function' ? Boolean(exec.call(document, 'copy')) : false;
  } catch {
    return false;
  } finally {
    if (textarea && textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
    if (
      prevFocused &&
      prevFocused !== document.body &&
      prevFocused !== textarea &&
      prevFocused.isConnected !== false &&
      typeof prevFocused.focus === 'function' &&
      document.activeElement !== prevFocused
    ) {
      try {
        prevFocused.focus();
      } catch {
        // Ignore focus restoration errors on detached or non-focusable nodes
      }
    }
  }
}

function isNativeShareAbort(err: unknown): boolean {
  if (isAbortError(err)) return true;
  if (err && typeof err === 'object') {
    try {
      const message = (err as { message?: unknown }).message;
      if (typeof message === 'string' && message.includes('AbortError')) return true;
    } catch {
      // Hostile or throwing message getter is treated as a non-abort error
    }
  }
  return false;
}

function safeRevokeObjectUrl(url: string): void {
  try {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  } catch {
    // Ignore revoke errors in restricted contexts
  }
}

export function getSafeShareUrl(rawHref?: string): string {
  const fallback = 'https://fb.netdev.be';
  const candidate =
    typeof rawHref === 'string'
      ? rawHref
      : typeof window !== 'undefined' && typeof window.location?.href === 'string'
        ? window.location.href
        : fallback;
  const trimmed = candidate.trim();
  if (!trimmed || /[\u0000-\u001f\u007f-\u009f]/.test(trimmed)) {
    return fallback;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      !parsed.username &&
      !parsed.password &&
      !/^https?:\/\/[^/?#]*@/i.test(trimmed)
    ) {
      return trimmed;
    }
  } catch {
    // Fall back to canonical URL
  }
  return fallback;
}

function triggerBlobDownload(
  content: string,
  mimeType: string,
  filename: string,
  pendingRevokes?: Set<{ timer: ReturnType<typeof setTimeout>; url: string }>,
): boolean {
  if (
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }
  try {
    const a = document.createElement('a');
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    if (!url) return false;
    let didClick = false;
    try {
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      try {
        a.click();
        didClick = true;
      } finally {
        try {
          if (a.parentNode) {
            a.parentNode.removeChild(a);
          } else {
            document.body.removeChild(a);
          }
        } catch {
          // Already detached
        }
      }
      return true;
    } catch {
      return false;
    } finally {
      if (didClick) {
        const entry = {
          url,
          timer: setTimeout(() => {
            pendingRevokes?.delete(entry);
            safeRevokeObjectUrl(url);
          }, 1000),
        };
        pendingRevokes?.add(entry);
      } else {
        safeRevokeObjectUrl(url);
      }
    }
  } catch {
    return false;
  }
}

function renderPulseCanvas(params: {
  title: string;
  dateLabel: string;
  ytdLabel: string;
  ytdValue: string;
  todayLabel: string;
  todayValue: string;
  rideabilityLabel: string;
  rideabilityValue: string;
  co2Label: string;
  co2Value: string;
  kmLabel: string;
  kmValue: string;
  carsLabel: string;
  carsValue: string;
  topCorridorLabel: string;
  topCorridorValue: string;
}): HTMLCanvasElement | null {
  const width = 1200;
  const height = 630;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Deep slate-emerald gradient background
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#050914');
  bg.addColorStop(0.55, '#0b1d2e');
  bg.addColorStop(1, '#062c24');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle decorative glow circles
  ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
  ctx.beginPath();
  ctx.arc(1030, 110, 210, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(59, 130, 246, 0.12)';
  ctx.beginPath();
  ctx.arc(160, 560, 200, 0, Math.PI * 2);
  ctx.fill();

  // Outer border frame
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, width - 48, height - 48);

  // Brand header
  ctx.fillStyle = '#34d399';
  ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
  ctx.fillText('FB.NETDEV.BE  •  BRUSSELS MOBILITY OPEN DATA', 64, 82);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 44px system-ui, -apple-system, sans-serif';
  ctx.fillText(params.title, 64, 138);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 20px system-ui, -apple-system, sans-serif';
  ctx.fillText(params.dateLabel, 64, 174);

  // Helper to draw KPI card
  const drawCard = (
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    value: string,
    accent: string,
  ) => {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, w, h);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 16px system-ui, -apple-system, sans-serif';
    ctx.fillText(label, x + 22, y + 36);

    ctx.fillStyle = accent;
    ctx.font = '900 38px system-ui, -apple-system, sans-serif';
    ctx.fillText(value, x + 22, y + 92);
  };

  // Row 1: YTD, Today, Rideability
  drawCard(64, 212, 340, 124, params.ytdLabel, params.ytdValue, '#ffffff');
  drawCard(430, 212, 340, 124, params.todayLabel, params.todayValue, '#38bdf8');
  drawCard(796, 212, 340, 124, params.rideabilityLabel, params.rideabilityValue, '#34d399');

  // Row 2: KM Cycled, CO2 Avoided, Car Trips
  drawCard(64, 360, 340, 124, params.kmLabel, params.kmValue, '#e2e8f0');
  drawCard(430, 360, 340, 124, params.co2Label, params.co2Value, '#34d399');
  drawCard(796, 360, 340, 124, params.carsLabel, params.carsValue, '#fbbf24');

  // Footer strip
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 20px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${params.topCorridorLabel}: ${params.topCorridorValue}`, 64, 548);

  ctx.fillStyle = '#64748b';
  ctx.font = '600 16px system-ui, -apple-system, sans-serif';
  ctx.fillText('CC-BY-SA-4.0  •  https://fb.netdev.be', 64, 580);

  return canvas;
}

export const ShareSnapshotModal: React.FC<ShareSnapshotModalProps> = ({
  isOpen,
  onClose,
  isDark,
  ytdTotal,
  todayTotal,
  hourTotal,
  weather,
  corridorReport,
  selectedStationId,
}) => {
  const { t, formatNumber, localizeCorridor } = useI18n();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRevokesRef = useRef<Set<{ timer: ReturnType<typeof setTimeout>; url: string }>>(
    new Set(),
  );
  const isOpenRef = useRef<boolean>(isOpen);
  const isMountedRef = useRef<boolean>(true);
  const openSessionRef = useRef<number>(0);
  const copyRequestIdRef = useRef<number>(0);
  isOpenRef.current = isOpen;

  useFocusTrap({ isOpen, containerRef: dialogRef, onClose });

  useEffect(() => {
    isMountedRef.current = true;
    const pendingRevokes = pendingRevokesRef.current;
    return () => {
      isMountedRef.current = false;
      openSessionRef.current += 1;
      for (const entry of pendingRevokes) {
        clearTimeout(entry.timer);
        safeRevokeObjectUrl(entry.url);
      }
      pendingRevokes.clear();
    };
  }, []);

  useEffect(() => {
    openSessionRef.current += 1;
    if (!isOpen) {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopied(false);
      setCopyFailed(false);
    }
    return () => {
      openSessionRef.current += 1;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [isOpen]);

  const score =
    weather && Number.isFinite(weather.rideabilityScore)
      ? Math.round(Math.min(100, Math.max(0, weather.rideabilityScore)))
      : null;
  const temp =
    weather && Number.isFinite(weather.temperature) ? `${weather.temperature}°C` : '—';
  const topCorridor = Array.isArray(corridorReport?.corridors)
    ? corridorReport.corridors.find((c) => Boolean(c && typeof c.corridor === 'string' && c.corridor.trim().length > 0))
    : undefined;
  const eco = corridorReport?.ecoImpact;
  const co2AvoidedKg = safeNonNegative(eco?.co2AvoidedKg);
  const rawTonnes = eco?.co2AvoidedTonnes;
  const co2AvoidedTonnes =
    typeof rawTonnes === 'number' && Number.isFinite(rawTonnes) && rawTonnes > 0
      ? rawTonnes
      : co2AvoidedKg / 1000;
  const estimatedKmCycled = safeNonNegative(eco?.estimatedKmCycled);
  const carCommutesAvoided = safeNonNegative(eco?.carCommutesAvoided);

  const co2Display =
    co2AvoidedKg >= 1000
      ? `${formatNumber(co2AvoidedTonnes, { maximumFractionDigits: 2 })} t`
      : `${formatNumber(Math.round(co2AvoidedKg))} kg`;

  const ytdStr = formatNumber(safeNonNegative(ytdTotal));
  const todayStr = `+${formatNumber(safeNonNegative(todayTotal))}`;
  const kmStr = `${formatNumber(Math.round(estimatedKmCycled))} km`;
  const carsStr = formatNumber(carCommutesAvoided);
  const rideabilityStr = score !== null ? `${score}/100 · ${temp}` : '—';
  const dateStamp = new Date().toISOString().slice(0, 10);
  const topCorridorStr = topCorridor
    ? `${localizeCorridor(topCorridor.corridor)} (${formatNumber(safeNonNegative(topCorridor.totalDayCount))})`
    : '—';
  const regionDateLabel = t('snapshotRegionLabel', { date: dateStamp });

  const shareUrl = getSafeShareUrl();
  const safeSelectedStationId =
    typeof selectedStationId === 'string'
      ? selectedStationId.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim()
      : '';
  const summaryText = [
    `🚴 ${t('appTitle')} (${dateStamp})`,
    `${t('snapshotYtd')}: ${ytdStr}`,
    `${t('snapshotToday')}: ${todayStr} (+${formatNumber(safeNonNegative(hourTotal))}/h)`,
    `${t('snapshotRideability')}: ${rideabilityStr}`,
    `${t('snapshotCo2')}: ${co2Display} | ${kmStr} | ${carsStr} ${t('carTripsDisplacedLabel')}`,
    safeSelectedStationId
      ? t('snapshotStationPrefix', { id: safeSelectedStationId })
      : `${t('snapshotTopCorridor')}: ${topCorridorStr}`,
    shareUrl,
  ].join('\n');

  const handleDownloadPng = () => {
    trackEvent('data_export', {
      export_format: 'png_card',
      station_id: selectedStationId,
      tab_name: 'dashboard',
    });
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    try {
      const canvas = renderPulseCanvas({
        title: t('appTitle'),
        dateLabel: regionDateLabel,
        ytdLabel: t('snapshotYtd'),
        ytdValue: ytdStr,
        todayLabel: t('snapshotToday'),
        todayValue: todayStr,
        rideabilityLabel: t('snapshotRideability'),
        rideabilityValue: rideabilityStr,
        co2Label: t('snapshotCo2'),
        co2Value: co2Display,
        kmLabel: t('snapshotKm'),
        kmValue: kmStr,
        carsLabel: t('snapshotCars'),
        carsValue: carsStr,
        topCorridorLabel: t('snapshotTopCorridor'),
        topCorridorValue: topCorridorStr,
      });
      if (!canvas) return;
      const dataUrl = canvas.toDataURL('image/png');
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png')) return;
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `brussels-bike-pulse-${dateStamp}.png`;
      document.body.appendChild(a);
      try {
        a.click();
      } finally {
        try {
          if (a.parentNode) {
            a.parentNode.removeChild(a);
          } else {
            document.body.removeChild(a);
          }
        } catch {
          // Already detached
        }
      }
    } catch {
      // Canvas export unavailable in restricted context
    }
  };

  const handleCopySummary = async () => {
    const session = openSessionRef.current;
    const copyRequestId = ++copyRequestIdRef.current;
    trackEvent('data_export', {
      export_format: 'copy_summary',
      station_id: selectedStationId,
      tab_name: 'dashboard',
    });
    let didCopy = false;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
        await navigator.clipboard.writeText(summaryText);
        didCopy = true;
      }
    } catch {
      didCopy = false;
    }

    if (
      !isMountedRef.current ||
      !isOpenRef.current ||
      openSessionRef.current !== session ||
      copyRequestIdRef.current !== copyRequestId
    ) {
      return;
    }

    if (!didCopy) {
      didCopy = fallbackExecCopy(summaryText);
    }

    if (
      !isMountedRef.current ||
      !isOpenRef.current ||
      openSessionRef.current !== session ||
      copyRequestIdRef.current !== copyRequestId
    ) {
      return;
    }

    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }

    if (didCopy) {
      setCopied(true);
      setCopyFailed(false);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        if (isMountedRef.current && openSessionRef.current === session) {
          setCopied(false);
        }
      }, 2200);
    } else {
      setCopied(false);
      setCopyFailed(true);
    }
  };

  const handleNativeShare = async () => {
    const session = openSessionRef.current;
    trackEvent('data_export', {
      export_format: 'native_share',
      station_id: selectedStationId,
      tab_name: 'dashboard',
    });
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: t('appTitle'),
          text: summaryText,
          url: shareUrl,
        });
      } catch (err) {
        if (isNativeShareAbort(err)) return;
        if (!isMountedRef.current || !isOpenRef.current || openSessionRef.current !== session) return;
        // Recover from non-abort share failures by falling back to clipboard copy
        await handleCopySummary();
      }
    }
  };

  const handleExportCsv = () => {
    trackEvent('data_export', {
      export_format: 'csv_corridors',
      station_id: selectedStationId,
      tab_name: 'dashboard',
    });
    try {
      const csv = formatCorridorReportAsCsv(corridorReport);
      triggerBlobDownload(
        csv,
        'text/csv;charset=utf-8',
        `brussels-bike-corridors-${dateStamp}.csv`,
        pendingRevokesRef.current,
      );
    } catch {
      // Export unavailable when report or DOM APIs are restricted
    }
  };

  const handleExportJson = () => {
    trackEvent('data_export', {
      export_format: 'json_snapshot',
      station_id: selectedStationId,
      tab_name: 'dashboard',
    });
    try {
      const json = formatCorridorReportAsJson(corridorReport, { pretty: true });
      triggerBlobDownload(
        json,
        'application/json;charset=utf-8',
        `brussels-bike-corridors-${dateStamp}.json`,
        pendingRevokesRef.current,
      );
    } catch {
      // Export unavailable when report or DOM APIs are restricted
    }
  };

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-snapshot-title"
      aria-describedby="share-snapshot-subtitle"
      onClick={(e) => {
        if (!e || e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`w-full max-w-2xl max-h-[92vh] overflow-y-auto custom-scrollbar p-5 sm:p-6 rounded-3xl border shadow-2xl outline-none ${
          isDark
            ? 'bg-[#0f172a] border-white/20 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
            {/* Modal Header */}
            <div className="flex justify-between items-start gap-3 pb-4 border-b border-slate-500/20">
              <div>
                <h3 id="share-snapshot-title" className="text-lg font-black flex items-center gap-2">
                  <Share2 size={18} className="text-emerald-700 dark:text-emerald-400" aria-hidden="true" /> {t('shareModalTitle')}
                </h3>
                <p id="share-snapshot-subtitle" className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  {t('shareModalSubtitle')}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('closeModal')}
                aria-keyshortcuts="Escape"
                className={`p-2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                  isDark
                    ? 'hover:bg-white/10 text-slate-300 hover:text-white'
                    : 'hover:bg-slate-100 text-slate-700 hover:text-slate-900'
                }`}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            {/* Live SVG Pulse Card Preview */}
            <div className="my-4 rounded-2xl overflow-hidden border border-emerald-500/30 shadow-lg">
              <svg
                viewBox="0 0 1200 630"
                className="w-full h-auto block"
                role="img"
                aria-label={t('shareModalTitle')}
              >
                <defs>
                  <linearGradient id="pulseCardBg" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#050914" />
                    <stop offset="55%" stopColor="#0b1d2e" />
                    <stop offset="100%" stopColor="#062c24" />
                  </linearGradient>
                </defs>
                <rect width="1200" height="630" fill="url(#pulseCardBg)" />
                <circle cx="1030" cy="110" r="210" fill="rgba(16,185,129,0.14)" />
                <circle cx="160" cy="560" r="200" fill="rgba(59,130,246,0.12)" />
                <rect
                  x="24"
                  y="24"
                  width="1152"
                  height="582"
                  rx="20"
                  fill="none"
                  stroke="rgba(16,185,129,0.35)"
                  strokeWidth="3"
                />
                <text x="64" y="82" fill="#34d399" fontSize="20" fontWeight="700" fontFamily="system-ui, sans-serif">
                  FB.NETDEV.BE • BRUSSELS MOBILITY OPEN DATA
                </text>
                <text x="64" y="138" fill="#f8fafc" fontSize="42" fontWeight="900" fontFamily="system-ui, sans-serif">
                  {t('appTitle')}
                </text>
                <text x="64" y="174" fill="#94a3b8" fontSize="20" fontWeight="600" fontFamily="system-ui, sans-serif">
                  {regionDateLabel}
                </text>

                {/* Row 1 Cards */}
                <g transform="translate(64,212)">
                  <rect width="340" height="124" rx="14" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.14)" />
                  <text x="22" y="36" fill="#94a3b8" fontSize="16" fontWeight="700" fontFamily="system-ui, sans-serif">
                    {t('snapshotYtd')}
                  </text>
                  <text x="22" y="92" fill="#ffffff" fontSize="38" fontWeight="900" fontFamily="system-ui, sans-serif">
                    {ytdStr}
                  </text>
                </g>

                <g transform="translate(430,212)">
                  <rect width="340" height="124" rx="14" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.14)" />
                  <text x="22" y="36" fill="#94a3b8" fontSize="16" fontWeight="700" fontFamily="system-ui, sans-serif">
                    {t('snapshotToday')}
                  </text>
                  <text x="22" y="92" fill="#38bdf8" fontSize="38" fontWeight="900" fontFamily="system-ui, sans-serif">
                    {todayStr}
                  </text>
                </g>

                <g transform="translate(796,212)">
                  <rect width="340" height="124" rx="14" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.14)" />
                  <text x="22" y="36" fill="#94a3b8" fontSize="16" fontWeight="700" fontFamily="system-ui, sans-serif">
                    {t('snapshotRideability')}
                  </text>
                  <text x="22" y="92" fill="#34d399" fontSize="36" fontWeight="900" fontFamily="system-ui, sans-serif">
                    {rideabilityStr}
                  </text>
                </g>

                {/* Row 2 Cards */}
                <g transform="translate(64,360)">
                  <rect width="340" height="124" rx="14" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.14)" />
                  <text x="22" y="36" fill="#94a3b8" fontSize="16" fontWeight="700" fontFamily="system-ui, sans-serif">
                    {t('snapshotKm')}
                  </text>
                  <text x="22" y="92" fill="#e2e8f0" fontSize="36" fontWeight="900" fontFamily="system-ui, sans-serif">
                    {kmStr}
                  </text>
                </g>

                <g transform="translate(430,360)">
                  <rect width="340" height="124" rx="14" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.14)" />
                  <text x="22" y="36" fill="#94a3b8" fontSize="16" fontWeight="700" fontFamily="system-ui, sans-serif">
                    {t('snapshotCo2')}
                  </text>
                  <text x="22" y="92" fill="#34d399" fontSize="36" fontWeight="900" fontFamily="system-ui, sans-serif">
                    {co2Display}
                  </text>
                </g>

                <g transform="translate(796,360)">
                  <rect width="340" height="124" rx="14" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.14)" />
                  <text x="22" y="36" fill="#94a3b8" fontSize="16" fontWeight="700" fontFamily="system-ui, sans-serif">
                    {t('snapshotCars')}
                  </text>
                  <text x="22" y="92" fill="#fbbf24" fontSize="36" fontWeight="900" fontFamily="system-ui, sans-serif">
                    {carsStr}
                  </text>
                </g>

                <text x="64" y="548" fill="#cbd5e1" fontSize="20" fontWeight="700" fontFamily="system-ui, sans-serif">
                  {t('snapshotTopCorridor')}: {topCorridorStr}
                </text>
                <text x="64" y="580" fill="#64748b" fontSize="16" fontWeight="600" fontFamily="system-ui, sans-serif">
                  CC-BY-SA-4.0 • https://fb.netdev.be
                </text>
              </svg>
            </div>

            {/* Share & Download Actions */}
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleDownloadPng}
                className="flex-1 min-w-[160px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Download size={15} aria-hidden="true" /> {t('downloadPng')}
              </button>

              <button
                type="button"
                onClick={handleCopySummary}
                aria-describedby={copyFailed ? 'share-copy-fallback' : undefined}
                className={`flex-1 min-w-[160px] px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 border transition-colors cursor-pointer ${
                  copyFailed
                    ? isDark
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25'
                      : 'bg-amber-50 border-amber-400 text-amber-900 hover:bg-amber-100'
                    : isDark
                      ? 'bg-white/10 border-white/15 hover:bg-white/15 text-white'
                      : 'bg-slate-100 border-slate-200 hover:bg-slate-200 text-slate-900'
                }`}
              >
                {copied ? <Check size={15} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                {copied ? t('copied') : t('copySummary')}
              </button>
              <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
                {copied ? t('copied') : copyFailed ? shareUrl : ''}
              </span>

              {canNativeShare && (
                <button
                  type="button"
                  onClick={handleNativeShare}
                  className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Share2 size={15} aria-hidden="true" /> {t('shareNative')}
                </button>
              )}
            </div>
            {copyFailed && (
              <p
                id="share-copy-fallback"
                data-testid="share-copy-fallback"
                role="note"
                tabIndex={0}
                aria-label={t('copySummary')}
                className={`mt-2 px-3 py-2 rounded-xl text-xs font-mono break-all select-all border focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  isDark
                    ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
                }`}
              >
                {shareUrl}
              </p>
            )}

            {/* Open-Data Export Triggers */}
            <div
              className={`mt-4 p-4 rounded-2xl border ${
                isDark ? 'bg-black/30 border-white/10' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-2.5">
                {t('openDataExportTitle')}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                  }`}
                >
                  <FileSpreadsheet size={14} aria-hidden="true" /> {t('exportCsv')}
                </button>

                <button
                  type="button"
                  onClick={handleExportJson}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-blue-500/15 border-blue-500/30 text-blue-300 hover:bg-blue-500/25'
                      : 'bg-blue-50 border-blue-200 text-blue-800 hover:bg-blue-100'
                  }`}
                >
                  <FileJson size={14} aria-hidden="true" /> {t('exportJson')}
                </button>

                <a
                  href="/api/export.csv"
                  download={`brussels-live-counters-${dateStamp}.csv`}
                  onClick={() =>
                    trackEvent('data_export', {
                      export_format: 'csv_live',
                      station_id: selectedStationId,
                      tab_name: 'dashboard',
                    })
                  }
                  className={`px-3 py-2 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors ${
                    isDark
                      ? 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <ExternalLink size={13} aria-hidden="true" /> {t('apiCsvLink')}
                </a>
              </div>
            </div>

            {/* Footer */}
            <div className="pt-4 mt-4 border-t border-slate-500/20 flex justify-between items-center">
              <span className="text-[10px] text-slate-600 dark:text-slate-300">{t('closeHint')}</span>
              <button
                type="button"
                onClick={onClose}
                aria-keyshortcuts="Escape"
                className="px-4 py-2 bg-slate-800 dark:bg-white/10 text-white rounded-xl text-xs font-bold hover:bg-slate-700 dark:hover:bg-white/20 transition-colors cursor-pointer"
              >
                {t('closeModal')}
              </button>
            </div>
      </div>
    </div>
  );
};
