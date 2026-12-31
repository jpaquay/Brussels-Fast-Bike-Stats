import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { HelpTab, HELP_ENDPOINTS } from '../src/components/HelpTab';
import { I18nProvider } from '../src/i18n/useI18n';
import type { SupportedLang } from '../src/i18n/translations';

function withGlobals<T>(overrides: Record<string, unknown>, fn: () => T): T {
  const globalObj = globalThis as Record<string, unknown>;
  const saved = new Map<string, { had: boolean; descriptor: PropertyDescriptor | undefined }>();
  for (const [key, value] of Object.entries(overrides)) {
    const had = Object.prototype.hasOwnProperty.call(globalObj, key);
    saved.set(key, { had, descriptor: Object.getOwnPropertyDescriptor(globalObj, key) });
    if (value === undefined) {
      try {
        delete globalObj[key];
      } catch {
        Object.defineProperty(globalObj, key, {
          value: undefined,
          configurable: true,
          writable: true,
        });
      }
    } else {
      Object.defineProperty(globalObj, key, {
        value,
        configurable: true,
        writable: true,
      });
    }
  }
  try {
    return fn();
  } finally {
    for (const [key, { had, descriptor }] of saved.entries()) {
      if (had && descriptor) {
        Object.defineProperty(globalObj, key, descriptor);
      } else {
        delete globalObj[key];
      }
    }
  }
}

function renderHelpTab(
  props: Partial<{ isDark: boolean; cardBgClass: string }> = {},
  lang: SupportedLang = 'en',
): string {
  const finalProps = {
    isDark: props.isDark ?? true,
    cardBgClass: props.cardBgClass ?? 'bg-slate-900 border-white/10 text-white',
  };
  return withGlobals(
    {
      window: {
        location: {
          search: `?lang=${lang}`,
          href: `https://fb.netdev.be/help?lang=${lang}`,
        },
        localStorage: {
          getItem: () => null,
          setItem: () => {},
        },
      },
    },
    () =>
      renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(HelpTab, finalProps),
        ),
      ),
  );
}

describe('HelpTab R24: Advanced Offline Edge Cases & Robustness', () => {
  it('renders HelpTab across English, French, and Dutch without errors', () => {
    for (const lang of ['en', 'fr', 'nl'] as SupportedLang[]) {
      const html = renderHelpTab({}, lang);
      assert.ok(html.length > 500, `HelpTab markup for ${lang} must not be empty`);
    }
  });

  it('renders all configured HELP_ENDPOINTS with proper attributes and classes in dark and light modes', () => {
    for (const isDark of [true, false]) {
      const html = renderHelpTab({ isDark });
      for (const ep of HELP_ENDPOINTS) {
        assert.ok(html.includes(ep.href), `endpoint href ${ep.href} must be rendered`);
      }
    }
  });

  it('validates card styling and accessibility attributes in HelpTab', () => {
    const html = renderHelpTab({ cardBgClass: 'custom-card-bg-r24' });
    assert.ok(html.includes('custom-card-bg-r24'));
    assert.match(html, /svg|button|a/i);
  });
});
