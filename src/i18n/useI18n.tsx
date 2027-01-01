import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { SurgeStatus } from '../types';
import {
  DEFAULT_LANG,
  LANG_LOCALES,
  LANG_STORAGE_KEY,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeGearTipForLang,
  localizeMomentumForLang,
  localizeMonthFullForLang,
  localizeWeatherConditionForLang,
  MONTH_LABELS,
  normalizeLang,
  SUPPORTED_LANGS,
  translate,
  type SupportedLang,
  type TranslationKey,
} from './translations';

export interface I18nContextValue {
  lang: SupportedLang;
  locale: string;
  setLang: (lang: SupportedLang) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  getMonthShort: (monthIdx: number) => string;
  localizeCorridor: (id: string) => string;
  localizeCommune: (commune: string) => string;
  localizeDayShort: (dayKey: string) => string;
  localizeMonthFull: (monthIdx: number) => string;
  localizeGearTip: (tip: string) => string;
  localizeWeatherCondition: (condition: string) => string;
  localizeMomentum: (status: SurgeStatus | string) => string;
}

const BIDI_CLASS = '\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069';
const BIDI_RE = new RegExp(`[${BIDI_CLASS}]`, 'u');
const BIDI_ONLY_RE = new RegExp(`^[${BIDI_CLASS}]+$`, 'u');
const BIDI_OR_WS_CLASS = `${BIDI_CLASS}\\s`;
const BASE_ZERO_DIGIT_CLASS =
  '0\\u0660\\u06f0\\u0966\\u09e6\\u0a66\\u0ae6\\u0b66\\u0be6\\u0c66\\u0ce6\\u0d66\\u0e50\\u0ed0\\u0f20\\u1040\\u17e0\\u3007\\uff10';
const BASE_NON_ZERO_DIGIT_CLASS =
  '1-9\\u0661-\\u0669\\u06f1-\\u06f9\\u0967-\\u096f\\u09e7-\\u09ef\\u0a67-\\u0a6f\\u0ae7-\\u0aef\\u0b67-\\u0b6f\\u0be7-\\u0bef\\u0c67-\\u0c6f\\u0ce7-\\u0cef\\u0d67-\\u0d6f\\u0e51-\\u0e59\\u0ed1-\\u0ed9\\u0f21-\\u0f29\\u1041-\\u1049\\u17e1-\\u17e9\\u4e00\\u4e8c\\u4e09\\u56db\\u4e94\\u516d\\u4e03\\u516b\\u4e5d\\uff11-\\uff19';

function buildNumberingDigitClasses(): { zeroClass: string; nonZeroClass: string } {
  const baseZeroRe = new RegExp(`[${BASE_ZERO_DIGIT_CLASS}]`, 'u');
  const baseNonZeroRe = new RegExp(`[${BASE_NON_ZERO_DIGIT_CLASS}]`, 'u');
  const extraZeros = new Set<string>();
  const extraNonZeros = new Set<string>();
  const intlWithSupported = Intl as typeof Intl & {
    supportedValuesOf?: (key: string) => string[];
  };
  if (typeof intlWithSupported.supportedValuesOf === 'function') {
    try {
      const systems = intlWithSupported.supportedValuesOf('numberingSystem');
      for (const ns of systems) {
        try {
          const nf = new Intl.NumberFormat('en-GB', {
            numberingSystem: ns,
            useGrouping: false,
          } as Intl.NumberFormatOptions);
          for (const ch of nf.format(0)) {
            const cp = ch.codePointAt(0);
            if (cp !== undefined && !baseZeroRe.test(ch) && !baseNonZeroRe.test(ch)) {
              extraZeros.add(`\\u{${cp.toString(16)}}`);
            }
          }
          for (let d = 1; d <= 9; d += 1) {
            for (const ch of nf.format(d)) {
              const cp = ch.codePointAt(0);
              if (cp !== undefined && !baseZeroRe.test(ch) && !baseNonZeroRe.test(ch)) {
                extraNonZeros.add(`\\u{${cp.toString(16)}}`);
              }
            }
          }
        } catch {
          // Skip unsupported individual numbering system
        }
      }
    } catch {
      // Fallback to base BMP numbering-system ranges
    }
  }
  return {
    zeroClass: `${BASE_ZERO_DIGIT_CLASS}${Array.from(extraZeros).join('')}`,
    nonZeroClass: `${BASE_NON_ZERO_DIGIT_CLASS}${Array.from(extraNonZeros).join('')}`,
  };
}

const { zeroClass: ZERO_DIGIT_CLASS, nonZeroClass: NON_ZERO_DIGIT_CLASS } =
  buildNumberingDigitClasses();
const ANY_DIGIT_RE = new RegExp(`[${ZERO_DIGIT_CLASS}${NON_ZERO_DIGIT_CLASS}]`, 'u');
const NON_ZERO_DIGIT_RE = new RegExp(`[${NON_ZERO_DIGIT_CLASS}]`, 'u');
const LEADING_MINUS_ZERO_RE = new RegExp(
  `^([^${ZERO_DIGIT_CLASS}${NON_ZERO_DIGIT_CLASS}]*)[-\\u2212](?=[^${ZERO_DIGIT_CLASS}${NON_ZERO_DIGIT_CLASS}]*[${ZERO_DIGIT_CLASS}])`,
  'u',
);
const TRAILING_MINUS_ZERO_RE = new RegExp(`[-\\u2212]([${BIDI_OR_WS_CLASS}]*)$`, 'u');
const ACCOUNTING_NON_DIGIT_CLASS = `[^()${ZERO_DIGIT_CLASS}${NON_ZERO_DIGIT_CLASS}]`;
const ACCOUNTING_ZERO_RE = new RegExp(
  `^(${ACCOUNTING_NON_DIGIT_CLASS}*)\\(([^()]*[${ZERO_DIGIT_CLASS}][^()]*)\\)(${ACCOUNTING_NON_DIGIT_CLASS}*)$`,
  'u',
);

function stripFormattedNegativeZero(formatted: string): string {
  if (!ANY_DIGIT_RE.test(formatted) || NON_ZERO_DIGIT_RE.test(formatted)) return formatted;
  let next = formatted;
  if (/[-\u2212]/.test(next)) {
    next = next.replace(LEADING_MINUS_ZERO_RE, '$1');
    next = next.replace(TRAILING_MINUS_ZERO_RE, '$1');
  }
  const accountingZero = ACCOUNTING_ZERO_RE.exec(next);
  if (accountingZero) {
    next = `${accountingZero[1]}${accountingZero[2]}${accountingZero[3]}`;
  }
  return next;
}

function stripNegativeZeroViaParts(
  value: number,
  locale: string,
  options?: Intl.NumberFormatOptions
): string | null {
  try {
    const nf = new Intl.NumberFormat(locale, options);
    if (typeof nf.formatToParts !== 'function') return null;
    const parts = nf.formatToParts(value);
    let sawNumericPart = false;
    const minusIndices = new Set<number>();
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (part.type === 'integer' || part.type === 'fraction') {
        sawNumericPart = true;
        if (NON_ZERO_DIGIT_RE.test(part.value)) return null;
      } else if (part.type === 'minusSign') {
        minusIndices.add(i);
      }
    }
    if (!sawNumericPart) return null;
    const hasMinusSign = minusIndices.size > 0;
    const firstParen = hasMinusSign
      ? -1
      : parts.findIndex((p) => p.type === 'literal' && p.value.includes('('));
    const lastParen = hasMinusSign
      ? -1
      : (() => {
          for (let i = parts.length - 1; i >= 0; i -= 1) {
            if (parts[i].type === 'literal' && parts[i].value.includes(')')) return i;
          }
          return -1;
        })();
    const hasAccountingParens = !hasMinusSign && firstParen !== -1 && lastParen > firstParen;
    if (!hasMinusSign && !hasAccountingParens) return null;
    if ((hasMinusSign || hasAccountingParens) && options?.signDisplay === 'always') {
      return nf.format(0);
    }
    const dropBidiIndices = new Set<number>();
    for (const idx of minusIndices) {
      if (idx > 0 && parts[idx - 1].type === 'literal' && BIDI_ONLY_RE.test(parts[idx - 1].value)) {
        dropBidiIndices.add(idx - 1);
      }
      if (
        idx + 1 < parts.length &&
        parts[idx + 1].type === 'literal' &&
        BIDI_ONLY_RE.test(parts[idx + 1].value)
      ) {
        dropBidiIndices.add(idx + 1);
      }
    }
    return parts
      .map((part, idx) => {
        if (minusIndices.has(idx) || dropBidiIndices.has(idx)) return '';
        if (hasAccountingParens && idx === firstParen) return part.value.replace('(', '');
        if (hasAccountingParens && idx === lastParen) {
          const rev = part.value.lastIndexOf(')');
          return rev === -1 ? part.value : `${part.value.slice(0, rev)}${part.value.slice(rev + 1)}`;
        }
        return part.value;
      })
      .join('');
  } catch {
    return null;
  }
}

function finalizeFormattedNumber(
  raw: unknown,
  value: number,
  locale: string,
  options?: Intl.NumberFormatOptions
): string {
  const formatted = typeof raw === 'string' ? raw : String(raw);
  const needsPartsCheck =
    /[-\u2212()]/.test(formatted) &&
    (NON_ZERO_DIGIT_RE.test(formatted) ||
      (value < 0 && (options?.signDisplay === 'always' || BIDI_RE.test(formatted))));
  if (needsPartsCheck) {
    const stripped = stripNegativeZeroViaParts(value, locale, options);
    if (stripped !== null) return stripped;
  }
  return stripFormattedNegativeZero(formatted);
}

const NUMBER_FORMAT_OPTION_KEYS: readonly string[] = [
  'localeMatcher',
  'style',
  'currency',
  'currencyDisplay',
  'currencySign',
  'useGrouping',
  'minimumIntegerDigits',
  'minimumFractionDigits',
  'maximumFractionDigits',
  'minimumSignificantDigits',
  'maximumSignificantDigits',
  'numberingSystem',
  'notation',
  'compactDisplay',
  'signDisplay',
  'unit',
  'unitDisplay',
  'roundingIncrement',
  'roundingMode',
  'roundingPriority',
  'trailingZeroDisplay',
];

function snapshotNumberFormatOptions(
  options: unknown
): Intl.NumberFormatOptions | undefined {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return undefined;
  const snapshot: Record<string, unknown> = Object.create(null);
  const record = options as Record<string, unknown>;
  let sawAny = false;
  try {
    const ownKeys = Object.keys(record);
    for (let i = 0; i < ownKeys.length; i += 1) {
      const key = ownKeys[i];
      const val = record[key];
      if (val !== undefined) {
        snapshot[key] = val;
        sawAny = true;
      }
    }
    for (let i = 0; i < NUMBER_FORMAT_OPTION_KEYS.length; i += 1) {
      const key = NUMBER_FORMAT_OPTION_KEYS[i];
      if (Object.prototype.hasOwnProperty.call(snapshot, key)) continue;
      if (key in record) {
        const val = record[key];
        if (val !== undefined) {
          snapshot[key] = val;
          sawAny = true;
        }
      }
    }
  } catch {
    return undefined;
  }
  return sawAny ? (snapshot as Intl.NumberFormatOptions) : undefined;
}

function safeFormatNumber(
  value: number,
  locale: string,
  options?: Intl.NumberFormatOptions
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const normalized = value === 0 ? 0 : value;
  const safeOptions = snapshotNumberFormatOptions(options);
  try {
    return finalizeFormattedNumber(
      normalized.toLocaleString(locale, safeOptions),
      normalized,
      locale,
      safeOptions
    );
  } catch {
    if (safeOptions && locale !== LANG_LOCALES[DEFAULT_LANG]) {
      try {
        return finalizeFormattedNumber(
          normalized.toLocaleString(LANG_LOCALES[DEFAULT_LANG], safeOptions),
          normalized,
          LANG_LOCALES[DEFAULT_LANG],
          safeOptions
        );
      } catch {
        // Fall through to option-free formatting
      }
    }
    try {
      return finalizeFormattedNumber(normalized.toLocaleString(locale), normalized, locale);
    } catch {
      return String(normalized);
    }
  }
}

const I18nContext = createContext<I18nContextValue>({
  lang: DEFAULT_LANG,
  locale: LANG_LOCALES[DEFAULT_LANG],
  setLang: () => {},
  t: (key, vars) => translate(DEFAULT_LANG, key, vars),
  formatNumber: (value, options) => safeFormatNumber(value, LANG_LOCALES[DEFAULT_LANG], options),
  getMonthShort: (monthIdx) => {
    const months = MONTH_LABELS[DEFAULT_LANG];
    return Number.isInteger(monthIdx) && monthIdx >= 0 && monthIdx < months.length ? months[monthIdx] : '';
  },
  localizeCorridor: (id) => localizeCorridorForLang(DEFAULT_LANG, id),
  localizeCommune: (commune) => localizeCommuneForLang(DEFAULT_LANG, commune),
  localizeDayShort: (dayKey) => localizeDayShortForLang(DEFAULT_LANG, dayKey),
  localizeMonthFull: (monthIdx) => localizeMonthFullForLang(DEFAULT_LANG, monthIdx),
  localizeGearTip: (tip) => localizeGearTipForLang(DEFAULT_LANG, tip),
  localizeWeatherCondition: (condition) => localizeWeatherConditionForLang(DEFAULT_LANG, condition),
  localizeMomentum: (status) => localizeMomentumForLang(DEFAULT_LANG, status),
});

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

function parseExplicitLang(raw: string | null | undefined): SupportedLang | null {
  if (typeof raw !== 'string') return null;
  const lowered = raw.trim().toLowerCase();
  if (!lowered || lowered.length > 128) return null;
  if (SUPPORTED_LANGS.includes(lowered as SupportedLang)) {
    return lowered as SupportedLang;
  }
  const parts = lowered.split('-');
  if (parts.length < 2 || !BCP47_BASE_RE.test(parts[0])) return null;
  return isValidBcp47Tail(parts) ? (parts[0] as SupportedLang) : null;
}

function parseFirstExplicitLang(values: string[]): SupportedLang | null {
  for (const raw of values) {
    const parsed = parseExplicitLang(raw);
    if (parsed) return parsed;
  }
  return null;
}

function readUrlLang(): SupportedLang | null {
  if (typeof window === 'undefined') return null;
  try {
    const rawSearch = typeof window.location?.search === 'string' ? window.location.search : '';
    const searchFragIdx = rawSearch.indexOf('#');
    const search = searchFragIdx === -1 ? rawSearch : rawSearch.slice(0, searchFragIdx);
    const params = new URLSearchParams(search.replace(/^\?+/, ''));
    const searchValues = params.getAll('lang');
    const fromSearch = parseFirstExplicitLang(searchValues);
    if (fromSearch) return fromSearch;
    const hasNonEmptySearchLang = searchValues.some((v) => v.trim().length > 0);
    if (!hasNonEmptySearchLang && typeof window.location?.hash === 'string') {
      const hash = window.location.hash;
      const qIdx = hash.indexOf('?');
      if (qIdx !== -1) {
        const afterQ = hash.slice(qIdx + 1);
        const fragIdx = afterQ.indexOf('#');
        const hashQuery = fragIdx === -1 ? afterQ : afterQ.slice(0, fragIdx);
        return parseFirstExplicitLang(new URLSearchParams(hashQuery.replace(/^\?+/, '')).getAll('lang'));
      }
    }
    return null;
  } catch {
    return null;
  }
}

function readStoredLang(): SupportedLang | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LANG_STORAGE_KEY);
    return parseExplicitLang(raw);
  } catch {
    return null;
  }
}

function readNavigatorLang(): SupportedLang | null {
  if (typeof navigator === 'undefined') return null;
  try {
    const primary = navigator.language;
    const parsed = parseExplicitLang(primary);
    if (parsed) return parsed;
  } catch {
    // Ignore restricted navigator.language access errors
  }
  try {
    const list = navigator.languages;
    if (list && typeof list === 'object' && typeof list.length === 'number' && Number.isFinite(list.length)) {
      const maxEntries = Math.min(Math.max(0, Math.floor(list.length)), 32);
      for (let i = 0; i < maxEntries; i += 1) {
        try {
          const parsed = parseExplicitLang(list[i]);
          if (parsed) return parsed;
        } catch {
          // Ignore individual throwing entries
        }
      }
    }
  } catch {
    // Ignore restricted navigator.languages access errors
  }
  return null;
}

export function resolveInitialLang(): SupportedLang {
  const fromUrl = readUrlLang();
  if (fromUrl) return fromUrl;

  const fromStorage = readStoredLang();
  if (fromStorage) return fromStorage;

  const fromNavigator = readNavigatorLang();
  if (fromNavigator) return fromNavigator;

  return DEFAULT_LANG;
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<SupportedLang>(() => resolveInitialLang());

  useEffect(() => {
    if (typeof document !== 'undefined' && document.documentElement) {
      try {
        document.documentElement.lang = lang;
      } catch {
        // Ignore read-only document errors
      }
    }
    if (typeof window !== 'undefined') {
      try {
        const ndSetLang = (window as any).ndSetLang;
        if (typeof ndSetLang === 'function') {
          ndSetLang(lang);
        }
      } catch {
        // Ignore external hook errors
      }
    }
  }, [lang]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleLocationChange = () => {
      const urlLang = readUrlLang();
      if (urlLang) {
        setLangState((prev) => (prev === urlLang ? prev : urlLang));
      }
    };
    try {
      if (typeof window.addEventListener !== 'function') return;
      window.addEventListener('popstate', handleLocationChange);
      window.addEventListener('hashchange', handleLocationChange);
    } catch {
      return;
    }
    return () => {
      try {
        if (typeof window.removeEventListener === 'function') {
          window.removeEventListener('popstate', handleLocationChange);
          window.removeEventListener('hashchange', handleLocationChange);
        }
      } catch {
        // Ignore listener removal errors
      }
    };
  }, []);

  const setLang = useCallback((nextLang: SupportedLang) => {
    const normalized = normalizeLang(nextLang);
    setLangState(normalized);
    if (typeof window !== 'undefined') {
      try {
        const ndSetLang = (window as any).ndSetLang;
        if (typeof ndSetLang === 'function') {
          ndSetLang(normalized);
        }
      } catch {
        // Ignore external hook errors
      }
      try {
        window.localStorage.setItem(LANG_STORAGE_KEY, normalized);
      } catch {
        // Ignore storage quota or private-mode restrictions
      }
      try {
        const url = new URL(window.location.href);
        const searchParams = new URLSearchParams(url.search.replace(/^\?+/, ''));
        searchParams.set('lang', normalized);
        const nextSearch = searchParams.toString();
        let nextHash = url.hash;
        if (nextHash) {
          const qIdx = nextHash.indexOf('?');
          if (qIdx !== -1) {
            const afterQ = nextHash.slice(qIdx + 1);
            const fragIdx = afterQ.indexOf('#');
            const queryPart = fragIdx === -1 ? afterQ : afterQ.slice(0, fragIdx);
            const fragPart = fragIdx === -1 ? '' : afterQ.slice(fragIdx);
            const hashParams = new URLSearchParams(queryPart.replace(/^\?+/, ''));
            if (hashParams.has('lang')) {
              hashParams.delete('lang');
              const remaining = hashParams.toString();
              nextHash = remaining
                ? `${nextHash.slice(0, qIdx)}?${remaining}${fragPart}`
                : `${nextHash.slice(0, qIdx)}${fragPart}`;
            }
          }
        }
        const safePath = url.pathname.startsWith('//') || url.pathname.startsWith('/\\')
          ? `/${url.pathname.replace(/^[\\/]+/, '')}`
          : url.pathname || '/';
        window.history.replaceState({}, '', `${safePath}${nextSearch ? `?${nextSearch}` : ''}${nextHash}`);
      } catch {
        // Ignore history restrictions
      }
    }
  }, []);

  const value = useMemo<I18nContextValue>(() => {
    const locale = Object.prototype.hasOwnProperty.call(LANG_LOCALES, lang)
      ? LANG_LOCALES[lang]
      : LANG_LOCALES[DEFAULT_LANG];
    return {
      lang,
      locale,
      setLang,
      t: (key, vars) => translate(lang, key, vars),
      formatNumber: (num, options) => safeFormatNumber(num, locale, options),
      getMonthShort: (monthIdx) => {
        if (!Number.isInteger(monthIdx) || monthIdx < 0) return '';
        const months = Object.prototype.hasOwnProperty.call(MONTH_LABELS, lang)
          ? MONTH_LABELS[lang]
          : MONTH_LABELS[DEFAULT_LANG];
        return monthIdx < months.length ? months[monthIdx] : '';
      },
      localizeCorridor: (id) => localizeCorridorForLang(lang, id),
      localizeCommune: (commune) => localizeCommuneForLang(lang, commune),
      localizeDayShort: (dayKey) => localizeDayShortForLang(lang, dayKey),
      localizeMonthFull: (monthIdx) => localizeMonthFullForLang(lang, monthIdx),
      localizeGearTip: (tip) => localizeGearTipForLang(lang, tip),
      localizeWeatherCondition: (condition) => localizeWeatherConditionForLang(lang, condition),
      localizeMomentum: (status) => localizeMomentumForLang(lang, status),
    };
  }, [lang, setLang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
