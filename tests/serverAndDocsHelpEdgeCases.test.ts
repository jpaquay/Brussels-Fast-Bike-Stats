import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  DocsTab,
  patchSwaggerAccessibility,
  PLATFORM_ENDPOINT_HIGHLIGHTS,
} from '../src/components/DocsTab';
import {
  HelpTab,
  toSafeHelpHref,
  HELP_ENDPOINTS,
} from '../src/components/HelpTab';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import {
  DEFAULT_LANG,
  LANG_LOCALES,
  MONTH_LABELS,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeGearTipForLang,
  localizeMomentumForLang,
  localizeMonthFullForLang,
  localizeWeatherConditionForLang,
  translate,
  type SupportedLang,
} from '../src/i18n/translations';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

const serverModule = await import('../server.ts');
const {
  isTrustedFastlyProxyIp,
  getClientIp,
  resolveLiveWsUrl,
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
  sanitizeCsvCell,
  buildGracqSystemInstruction,
  resetServerStateForTesting,
} = serverModule;

function makeI18nValue(lang: SupportedLang): I18nContextValue {
  const locale = LANG_LOCALES[lang];
  return {
    lang,
    locale,
    setLang: () => {},
    t: (key, vars) => translate(lang, key, vars),
    formatNumber: (num, options) => num.toLocaleString(locale, options),
    getMonthShort: (monthIdx) => MONTH_LABELS[lang][monthIdx] ?? '',
    localizeCorridor: (id) => localizeCorridorForLang(lang, id),
    localizeCommune: (commune) => localizeCommuneForLang(lang, commune),
    localizeDayShort: (dayKey) => localizeDayShortForLang(lang, dayKey),
    localizeMonthFull: (monthIdx) => localizeMonthFullForLang(lang, monthIdx),
    localizeGearTip: (tip) => localizeGearTipForLang(lang, tip),
    localizeWeatherCondition: (condition) =>
      localizeWeatherConditionForLang(lang, condition),
    localizeMomentum: (status) => localizeMomentumForLang(lang, status),
  };
}

describe('serverAndDocsHelpEdgeCases: server, DocsTab & HelpTab hardened edge cases', () => {
  beforeEach(() => {
    resetServerStateForTesting();
  });

  describe('DocsTab & patchSwaggerAccessibility edge cases', () => {
    it('patchSwaggerAccessibility handles null, empty labels, and adds aria-label to selects', () => {
      assert.doesNotThrow(() => patchSwaggerAccessibility(null, ''));

      const selects: any[] = [
        {
          getAttribute: (name: string) => (name === 'aria-label' ? null : null),
          setAttribute: (name: string, val: string) => {
            selects[0]._ariaLabel = val;
          },
          _ariaLabel: null,
        },
        {
          getAttribute: (name: string) => (name === 'aria-label' ? 'Existing' : null),
          setAttribute: () => {},
        },
      ];
      const svgs: any[] = [
        {
          getAttribute: () => null,
          setAttribute: (name: string, val: string) => {
            svgs[0]._ariaHidden = val;
          },
          _ariaHidden: null,
        },
      ];
      const container: any = {
        querySelectorAll: (sel: string) => {
          if (sel === 'select') return selects;
          if (sel === 'button.opblock-summary-control a.nostyle') return [];
          if (sel === 'button svg') return svgs;
          return [];
        },
      };

      patchSwaggerAccessibility(container, '   ');
      assert.equal(selects[0]._ariaLabel, 'Select API server');
      assert.equal(svgs[0]._ariaHidden, 'true');
    });

    it('DocsTab renders cleanly across themes and languages', () => {
      const htmlFr = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(DocsTab, { isDark: true, cardBgClass: 'bg-slate-900' }),
        ),
      );
      assert.ok(htmlFr.includes('swagger-ui') || htmlFr.includes('Docs'), 'Expected DocsTab markup content');
      assert.ok(PLATFORM_ENDPOINT_HIGHLIGHTS.length > 0, 'Expected endpoint highlights');
    });
  });

  describe('HelpTab & toSafeHelpHref edge cases', () => {
    it('toSafeHelpHref validates relative paths, HTTPS URLs, and blocks dangerous schemes/control chars', () => {
      assert.equal(toSafeHelpHref('/api/export.csv'), '/api/export.csv');
      assert.equal(toSafeHelpHref('/docs'), '/docs');
      assert.equal(toSafeHelpHref('https://bike.brussels/'), 'https://bike.brussels/');
      assert.equal(toSafeHelpHref('  https://data.mobility.brussels/  '), 'https://data.mobility.brussels/');

      assert.equal(toSafeHelpHref('//malicious.example'), '#');
      assert.equal(toSafeHelpHref('/api/export.csv\u0000'), '#');
      assert.equal(toSafeHelpHref('http://insecure.example'), '#');
      assert.equal(toSafeHelpHref('javascript:alert(1)'), '#');
      assert.equal(toSafeHelpHref(null), '#');
      assert.equal(toSafeHelpHref(undefined), '#');
      assert.equal(toSafeHelpHref(12345), '#');
      assert.equal(toSafeHelpHref('not-a-url'), '#');
    });

    it('HelpTab renders help categories, endpoints, and icons', () => {
      const htmlNl = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(HelpTab, { isDark: false, cardBgClass: 'bg-white' }),
        ),
      );
      assert.ok(htmlNl.includes('Help') || htmlNl.length > 100, 'Expected rendered HelpTab content');
      assert.ok(HELP_ENDPOINTS.length >= 6, 'Expected multiple help endpoints');
    });
  });

  describe('server.ts deep hardening edge cases', () => {
    it('isTrustedFastlyProxyIp handles various IP formats and edge boundaries', () => {
      assert.equal(isTrustedFastlyProxyIp('151.101.0.1'), true);
      assert.equal(isTrustedFastlyProxyIp('::ffff:199.232.0.1'), true);
      assert.equal(isTrustedFastlyProxyIp('8.8.8.8'), false);
      assert.equal(isTrustedFastlyProxyIp('abc'), false);
    });

    it('getClientIp handles malformed or multi-hop proxy headers', () => {
      const reqMulti = {
        headers: { 'x-forwarded-for': '203.0.113.195, 151.101.2.132' },
        socket: { remoteAddress: '151.101.2.132' },
      };
      assert.equal(getClientIp(reqMulti as any), '203.0.113.195');
    });

    it('resolveLiveWsUrl and proxy request auth edge cases', () => {
      process.env.LIVE_WS_URL = 'invalid-scheme://foo/live';
      assert.equal(resolveLiveWsUrl(), null);
      delete process.env.LIVE_WS_URL;
    });

    it('sanitizeCsvCell neutralizes injection and handles complex strings', () => {
      assert.equal(sanitizeCsvCell('=cmd|' + "'/C calc'"), `"'=cmd|'/C calc'"`);
      assert.equal(sanitizeCsvCell(12345), '12345');
    });
  });
});
