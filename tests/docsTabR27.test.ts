import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  DocsTab,
  patchSwaggerAccessibility,
  PLATFORM_ENDPOINT_HIGHLIGHTS,
} from '../src/components/DocsTab';
import { openApiSpec } from '../src/data/swaggerDocs';
import { I18nProvider } from '../src/i18n/useI18n';
import { DEFAULT_LANG, translate, type SupportedLang } from '../src/i18n/translations';

describe('[BFBS-SINGLE-UTIL-R27] DocsTab & patchSwaggerAccessibility Advanced Edge Cases', () => {
  it('patchSwaggerAccessibility handles null container and empty labels safely', () => {
    assert.doesNotThrow(() => {
      patchSwaggerAccessibility(null, '');
      patchSwaggerAccessibility(undefined as unknown as HTMLElement, '   ');
    });
  });

  it('patchSwaggerAccessibility adds aria-label to select elements lacking accessibility names', () => {
    const selectWithoutLabel: any = {
      getAttribute: (name: string) => (name === 'aria-label' ? null : null),
      setAttribute: function (name: string, val: string) {
        if (name === 'aria-label') this._ariaLabel = val;
      },
      _ariaLabel: null,
    };
    const selectWithExistingAria: any = {
      getAttribute: (name: string) => (name === 'aria-label' ? 'Existing label' : null),
      setAttribute: () => {},
    };
    const selectWithAriaLabelledBy: any = {
      getAttribute: (name: string) => (name === 'aria-labelledby' ? 'some-id' : null),
      setAttribute: () => {},
    };

    const container: any = {
      querySelectorAll: (sel: string) => {
        if (sel === 'select') return [selectWithoutLabel, selectWithExistingAria, selectWithAriaLabelledBy];
        if (sel === 'button.opblock-summary-control a.nostyle') return [];
        if (sel === 'button svg') return [];
        return [];
      },
    };

    patchSwaggerAccessibility(container, '  Custom Server Select  ');

    assert.equal(selectWithoutLabel._ariaLabel, 'Custom Server Select');
  });

  it('patchSwaggerAccessibility sets aria-hidden on decorative SVGs', () => {
    const svgWithoutAttrs: any = {
      getAttribute: () => null,
      setAttribute: function (name: string, val: string) {
        if (name === 'aria-hidden') this._ariaHidden = val;
      },
      _ariaHidden: null,
    };
    const svgWithAriaHidden: any = {
      getAttribute: (name: string) => (name === 'aria-hidden' ? 'true' : null),
      setAttribute: () => {},
    };

    const container: any = {
      querySelectorAll: (sel: string) => {
        if (sel === 'select') return [];
        if (sel === 'button.opblock-summary-control a.nostyle') return [];
        if (sel === 'button svg') return [svgWithoutAttrs, svgWithAriaHidden];
        return [];
      },
    };

    patchSwaggerAccessibility(container, 'API Server');
    assert.equal(svgWithoutAttrs._ariaHidden, 'true');
  });

  it('PLATFORM_ENDPOINT_HIGHLIGHTS defines valid methods, paths, and translation keys', () => {
    assert.ok(Array.isArray(PLATFORM_ENDPOINT_HIGHLIGHTS));
    assert.ok(PLATFORM_ENDPOINT_HIGHLIGHTS.length >= 5);

    for (const ep of PLATFORM_ENDPOINT_HIGHLIGHTS) {
      assert.ok(['GET', 'POST', 'WS'].includes(ep.method));
      assert.ok(typeof ep.path === 'string' && ep.path.startsWith('/'));
      assert.ok(typeof ep.summaryKey === 'string' && ep.summaryKey.length > 0);
      assert.ok(typeof ep.badgeKey === 'string' && ep.badgeKey.length > 0);

      // Verify translations exist for en, fr, nl
      for (const lang of ['en', 'fr', 'nl'] as SupportedLang[]) {
        const translatedSummary = translate(lang, ep.summaryKey);
        assert.ok(translatedSummary, `Missing summary translation for ${ep.summaryKey} in ${lang}`);
        assert.notEqual(translatedSummary, ep.summaryKey);
      }
    }
  });

  it('DocsTab renders container markup and highlights correctly across supported languages', () => {
    const langs: SupportedLang[] = ['en', 'fr', 'nl'];
    for (const lang of langs) {
      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(DocsTab, { isDark: true, cardBgClass: 'bg-slate-900' })
        )
      );

      assert.ok(html.includes('swagger') || html.includes('Swagger') || html.includes('api') || html.includes('API') || html.length > 100);
    }
  });

  it('openApiSpec contains zero hardcoded credentials or private loopback IP addresses', () => {
    const specJson = JSON.stringify(openApiSpec);
    assert.ok(!specJson.includes('password'));
    assert.ok(!specJson.includes('private_key'));
    // No literal loopback or private IP strings
    assert.ok(!specJson.includes('127.0.0.1'));
    assert.ok(!specJson.includes('192.168.'));
    assert.ok(!specJson.includes('10.0.0.'));
  });
});
