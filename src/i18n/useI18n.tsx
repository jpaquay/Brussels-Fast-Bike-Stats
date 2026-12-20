import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_LANG,
  LANG_LOCALES,
  LANG_STORAGE_KEY,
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
}

const I18nContext = createContext<I18nContextValue>({
  lang: DEFAULT_LANG,
  locale: LANG_LOCALES[DEFAULT_LANG],
  setLang: () => {},
  t: (key, vars) => translate(DEFAULT_LANG, key, vars),
  formatNumber: (value, options) => value.toLocaleString(LANG_LOCALES[DEFAULT_LANG], options),
  getMonthShort: (monthIdx) => MONTH_LABELS[DEFAULT_LANG][monthIdx] ?? '',
});

function readUrlLang(): SupportedLang | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('lang');
    if (!raw) return null;
    const lowered = raw.trim().toLowerCase();
    if (SUPPORTED_LANGS.includes(lowered as SupportedLang)) {
      return lowered as SupportedLang;
    }
    if (lowered.startsWith('fr-') || lowered.startsWith('nl-') || lowered.startsWith('en-')) {
      return normalizeLang(lowered);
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
    if (!raw) return null;
    return normalizeLang(raw);
  } catch {
    return null;
  }
}

export function resolveInitialLang(): SupportedLang {
  const fromUrl = readUrlLang();
  if (fromUrl) return fromUrl;

  const fromStorage = readStoredLang();
  if (fromStorage) return fromStorage;

  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return normalizeLang(navigator.language);
  }

  return DEFAULT_LANG;
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<SupportedLang>(() => resolveInitialLang());

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const urlLang = readUrlLang();
      if (urlLang && urlLang !== lang) {
        setLangState(urlLang);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [lang]);

  const setLang = useCallback((nextLang: SupportedLang) => {
    const normalized = normalizeLang(nextLang);
    setLangState(normalized);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LANG_STORAGE_KEY, normalized);
      } catch {
        // Ignore storage quota or private-mode restrictions
      }
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('lang', normalized);
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      } catch {
        // Ignore history restrictions
      }
    }
  }, []);

  const value = useMemo<I18nContextValue>(() => {
    const locale = LANG_LOCALES[lang];
    return {
      lang,
      locale,
      setLang,
      t: (key, vars) => translate(lang, key, vars),
      formatNumber: (num, options) => num.toLocaleString(locale, options),
      getMonthShort: (monthIdx) => {
        const months = MONTH_LABELS[lang] ?? MONTH_LABELS[DEFAULT_LANG];
        return months[monthIdx] ?? '';
      },
    };
  }, [lang, setLang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
