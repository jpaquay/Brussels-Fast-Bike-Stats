import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  resolveInitialLang,
  I18nProvider,
  useI18n,
} from '../src/i18n/useI18n';

describe('[R21] useI18n & resolveInitialLang Advanced Edge Cases', () => {
  it('resolveInitialLang reads from URL search params with sanitization', () => {
    const originalWindow = globalThis.window;
    try {
      (globalThis as any).window = {
        location: { search: '?lang=fr', hash: '' },
        localStorage: { getItem: () => null, setItem: () => {} },
      };
      assert.equal(resolveInitialLang(), 'fr');
    } finally {
      (globalThis as any).window = originalWindow;
    }
  });

  it('resolveInitialLang reads from URL hash query params when search is empty', () => {
    const originalWindow = globalThis.window;
    try {
      (globalThis as any).window = {
        location: { search: '', hash: '#/dashboard?lang=nl' },
        localStorage: { getItem: () => null, setItem: () => {} },
      };
      assert.equal(resolveInitialLang(), 'nl');
    } finally {
      (globalThis as any).window = originalWindow;
    }
  });

  it('resolveInitialLang falls back to localStorage when URL has no lang', () => {
    const originalWindow = globalThis.window;
    try {
      (globalThis as any).window = {
        location: { search: '', hash: '' },
        localStorage: { getItem: (key: string) => (key === 'fb-bxl-lang' ? 'fr' : null), setItem: () => {} },
      };
      assert.equal(resolveInitialLang(), 'fr');
    } finally {
      (globalThis as any).window = originalWindow;
    }
  });

  it('resolveInitialLang handles localStorage throwing safely', () => {
    const originalWindow = globalThis.window;
    try {
      (globalThis as any).window = {
        location: { search: '', hash: '' },
        localStorage: { getItem: () => { throw new Error('Storage disabled'); }, setItem: () => {} },
      };
      const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      const originalNavigator = globalThis.navigator;
      try {
        Object.defineProperty(globalThis, 'navigator', {
          value: { language: 'en-US' },
          configurable: true,
          writable: true,
        });
        assert.equal(resolveInitialLang(), 'en');
      } finally {
        if (desc) {
          Object.defineProperty(globalThis, 'navigator', desc);
        } else {
          (globalThis as any).navigator = originalNavigator;
        }
      }
    } finally {
      (globalThis as any).window = originalWindow;
    }
  });

  it('I18nProvider renders children and provides formatting and localization methods', () => {
    const TestConsumer: React.FC = () => {
      const { lang, formatNumber, getMonthShort, t } = useI18n();
      return React.createElement(
        'div',
        null,
        `lang:${lang}|num:${formatNumber(1234.56)}|month:${getMonthShort(0)}|title:${t('appTitle')}`
      );
    };

    const markup = renderToStaticMarkup(
      React.createElement(I18nProvider, null, React.createElement(TestConsumer, null))
    );
    assert.ok(markup.includes('lang:en'));
    assert.ok(markup.includes('1'));
    assert.ok(markup.includes('Jan'));
    assert.ok(markup.includes('Brussels Big Bike Counter'));
  });

  it('I18nProvider context formatNumber guards non-finite numbers', () => {
    const TestConsumer: React.FC = () => {
      const { formatNumber, getMonthShort } = useI18n();
      return React.createElement(
        'div',
        null,
        `nan:${formatNumber(NaN)}|inf:${formatNumber(Infinity)}|negMonth:${getMonthShort(-1)}|posMonth:${getMonthShort(12)}`
      );
    };

    const markup = renderToStaticMarkup(
      React.createElement(I18nProvider, null, React.createElement(TestConsumer, null))
    );
    assert.ok(markup.includes('nan:—'));
    assert.ok(markup.includes('inf:—'));
    assert.ok(markup.includes('negMonth:'));
    assert.ok(markup.includes('posMonth:'));
  });
});
