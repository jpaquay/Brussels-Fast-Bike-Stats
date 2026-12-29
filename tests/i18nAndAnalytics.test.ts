import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { renderSwaggerHtml } from '../src/data/swaggerDocs';

import {
  TRANSLATIONS,
  SUPPORTED_LANGS,
  localizeCorridorForLang,
  localizeCommuneForLang,
  localizeDayShortForLang,
  localizeMonthFullForLang,
  localizeGearTipForLang,
  localizeWeatherConditionForLang,
  localizeMomentumForLang,
  type TranslationKey,
} from '../src/i18n/translations.ts';
import { CORRIDORS, STATIONS } from '../src/data/stations.ts';
import {
  ALLOWED_GA4_EVENTS,
  ALLOWED_GA4_PARAMS,
  ALLOWED_GA4_EVENT_SET,
  ALLOWED_GA4_PARAM_SET,
  sanitizeAnalyticsValue,
  sanitizeAnalyticsParams,
  trackEvent,
  setAnalyticsContext,
} from '../src/services/analytics.ts';

function extractPlaceholders(str: string): string[] {
  const matches = str.match(/\{(\w+)\}/g) ?? [];
  return [...new Set(matches)].sort();
}

function extractObjectKeysFromJs(source: string, varName: string): Set<string> {
  const re = new RegExp(`var\\s+${varName}\\s*=\\s*\\{([\\s\\S]*?)\\};`);
  const match = re.exec(source);
  assert.ok(match, `Could not find ${varName} block in public/nd-analytics.js`);
  const body = match[1];
  const keys = new Set<string>();
  const keyRe = /^\s*([a-z0-9_]+)\s*:\s*1\b/gm;
  let m: RegExpExecArray | null;
  while ((m = keyRe.exec(body)) !== null) {
    keys.add(m[1]);
  }
  return keys;
}

describe('Trilingual i18n completeness, placeholder parity & localized domain helpers', () => {
  it('maintains 100% EN / FR / NL key parity, non-empty values, and identical interpolation placeholders', () => {
    const enKeys = Object.keys(TRANSLATIONS.en).sort() as TranslationKey[];
    assert.ok(enKeys.length >= 200, `Expected comprehensive key set, got ${enKeys.length}`);

    for (const lang of SUPPORTED_LANGS) {
      const langKeys = Object.keys(TRANSLATIONS[lang]).sort();
      assert.deepEqual(langKeys, enKeys, `Translation keys mismatch for '${lang}'`);

      for (const key of enKeys) {
        const val = TRANSLATIONS[lang][key];
        assert.equal(typeof val, 'string', `${lang}.${key} must be a string`);
        assert.ok(val.trim().length > 0, `${lang}.${key} must be non-empty`);

        const enVars = extractPlaceholders(TRANSLATIONS.en[key]);
        const langVars = extractPlaceholders(val);
        assert.deepEqual(
          langVars,
          enVars,
          `Placeholder mismatch for ${lang}.${key}: expected ${JSON.stringify(enVars)}, got ${JSON.stringify(langVars)}`,
        );
      }
    }
  });

  it('localizes all 6 corridors and all station communes across EN, FR, and NL', () => {
    for (const corridor of CORRIDORS) {
      const en = localizeCorridorForLang('en', corridor.id);
      const fr = localizeCorridorForLang('fr', corridor.id);
      const nl = localizeCorridorForLang('nl', corridor.id);
      assert.ok(en.length > 0 && fr.length > 0 && nl.length > 0);
      assert.notEqual(fr, 'European Quarter');
      assert.notEqual(nl, 'European Quarter');
    }
    assert.equal(localizeCorridorForLang('fr', 'eu-quarter'), 'Quartier Européen');
    assert.equal(localizeCorridorForLang('nl', 'eu-quarter'), 'Europese Wijk');
    assert.equal(localizeCorridorForLang('fr', 'unknown-id'), 'unknown-id');

    const communes = Array.from(new Set(STATIONS.map((s) => s.commune)));
    for (const commune of communes) {
      for (const lang of SUPPORTED_LANGS) {
        const localized = localizeCommuneForLang(lang, commune);
        assert.ok(localized.length > 0);
      }
    }
    assert.equal(localizeCommuneForLang('fr', 'Brussels-City'), 'Bruxelles-Ville');
    assert.equal(localizeCommuneForLang('nl', 'Brussels-City'), 'Brussel-Stad');
    assert.equal(localizeCommuneForLang('nl', 'Ixelles'), 'Elsene');
    assert.equal(localizeCommuneForLang('nl', 'Forest'), 'Vorst');
  });

  it('localizes short days, full months, weather conditions, gear tips, and momentum statuses', () => {
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    for (const d of days) {
      assert.ok(localizeDayShortForLang('en', d).length >= 2);
      assert.ok(localizeDayShortForLang('fr', d).length >= 2);
      assert.ok(localizeDayShortForLang('nl', d).length >= 2);
    }
    assert.equal(localizeDayShortForLang('fr', 'Mon'), 'Lun');
    assert.equal(localizeDayShortForLang('nl', 'Wed'), 'Wo');
    assert.equal(localizeDayShortForLang('nl', 'Sun'), 'Zo');

    for (let i = 0; i < 12; i++) {
      assert.ok(localizeMonthFullForLang('en', i).length > 0);
      assert.ok(localizeMonthFullForLang('fr', i).length > 0);
      assert.ok(localizeMonthFullForLang('nl', i).length > 0);
    }
    assert.equal(localizeMonthFullForLang('fr', 1), 'Février');
    assert.equal(localizeMonthFullForLang('nl', 2), 'Maart');
    assert.equal(localizeMonthFullForLang('en', 99), '');

    const conditions = [
      'Thunderstorm Warning',
      'Snow / Icy Tracks',
      'Rainy / Wet Tracks',
      'Strong Crosswinds',
      'Extreme Heatwave (>37°C)',
      'Hot & Clear Sky',
      'Chilly & Dry',
      'Sunny & Excellent',
      'Sunny & Clear',
      'Partly Cloudy',
      'Overcast',
      'Breezy & Overcast',
      'Breezy',
      'Chilly & Overcast',
      'Foggy / Low Visibility',
      'Light Rain / Drizzle',
      'Clear Night',
      'Offline Seasonal Estimate',
    ];
    for (const cond of conditions) {
      assert.notEqual(localizeWeatherConditionForLang('fr', cond), cond);
      assert.notEqual(localizeWeatherConditionForLang('nl', cond), cond);
    }

    const tips = [
      'Pack a waterproof rain shell & mudguards — wet cobbles and tram tracks around Brussels require extra braking distance.',
      'Switch on front and rear bike lights — low visibility along tunnels, underpasses, and evening commuter corridors.',
      'Canal crosswind advisory (gusts up to 48 km/h) — keep a firm grip on exposed Canal quays and Petite Ceinture bridges.',
      'Heat & hydration alert (>28°C) — carry extra water, apply sunscreen, and favor shaded routes like Avenue Louise or Bois de la Cambre.',
      'Wear windproof gloves and a thermal base layer — brisk air chills hands quickly on faster descents.',
      "Optimal Brussels cycling kit — standard commuter gear and sunglasses are ideal for today's ride.",
    ];
    for (const tip of tips) {
      const frTip = localizeGearTipForLang('fr', tip);
      const nlTip = localizeGearTipForLang('nl', tip);
      assert.notEqual(frTip, tip);
      assert.notEqual(nlTip, tip);
    }
    assert.match(localizeGearTipForLang('fr', tips[2]), /48 km\/h/);
    assert.match(localizeGearTipForLang('nl', tips[2]), /48 km\/u/);

    assert.equal(localizeMomentumForLang('en', 'surge'), 'SURGE');
    assert.equal(localizeMomentumForLang('fr', 'surge'), 'PIC');
    assert.equal(localizeMomentumForLang('nl', 'surge'), 'PIEK');
    assert.equal(localizeMomentumForLang('fr', 'quiet'), 'CALME');
    assert.equal(localizeMomentumForLang('nl', 'normal'), 'STABIEL');

    // Hero Active Network daily pace must explicitly state YTD avg across EN/FR/NL
    for (const lang of SUPPORTED_LANGS) {
      assert.match(TRANSLATIONS[lang].heroYtdDailyAvg, /YTD/);
      assert.match(TRANSLATIONS[lang].heroYtdDailyAvg, /\{count\}/);
    }
  });

  it('enforces prefers-reduced-motion and keyboard focus-visible safeguards in index.css and App.tsx', () => {
    const repoRoot = process.cwd();
    const css = fs.readFileSync(path.join(repoRoot, 'src', 'index.css'), 'utf8');
    const app = fs.readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');
    assert.match(css, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
    assert.match(css, /:focus-visible\s*\{/);
    assert.doesNotMatch(app, /from\s+['"]motion\/react['"]/);
    assert.match(app, /t\('heroYtdDailyAvg'/);
  });
});

describe('GA4 zero-PII analytics.ts & nd-analytics.js v3.2 parity', () => {
  const repoRoot = process.cwd();
  const ndAnalyticsPath = path.join(repoRoot, 'public', 'nd-analytics.js');
  const swPath = path.join(repoRoot, 'public', 'sw.js');
  const deadGtagPath = path.join(repoRoot, 'public', 'gtag-init.js');

  it('maintains 1:1 parity between src/services/analytics.ts allow-lists and public/nd-analytics.js', () => {
    const ndSource = fs.readFileSync(ndAnalyticsPath, 'utf8');
    const jsAllowedEvents = extractObjectKeysFromJs(ndSource, 'ALLOWED_EVENTS');
    const jsAllowedParams = extractObjectKeysFromJs(ndSource, 'ALLOWED_PARAMS');

    assert.equal(ALLOWED_GA4_EVENTS.length, 16);
    for (const ev of ALLOWED_GA4_EVENTS) {
      assert.ok(ALLOWED_GA4_EVENT_SET.has(ev));
      assert.ok(jsAllowedEvents.has(ev), `public/nd-analytics.js missing event '${ev}'`);
    }

    for (const param of ALLOWED_GA4_PARAMS) {
      assert.ok(ALLOWED_GA4_PARAM_SET.has(param));
      assert.ok(jsAllowedParams.has(param), `public/nd-analytics.js missing param '${param}'`);
    }

    // Preserve single-stream v4.2 netdev.be routing (zero retired stream IDs, zero IAP hosts, zero-innerHTML DOM safety)
    assert.match(ndSource, /G-YQNYQKCE0D/);
    assert.match(ndSource, /4459211697/);
    assert.match(ndSource, /send_page_view:\s*false/);
    assert.ok(!/G-4XW5WFHVZT|G-VMWPB248HQ|G-PB2Q34BJ5G/.test(ndSource), 'Retired GA4 IDs must not be present');
    assert.ok(!/totum\.netdev\.be|aicafe\.netdev\.be|flow\.netdev\.be|triple6\.netdev\.be/.test(ndSource), 'Private IAP hosts must not be in public analytics');
    assert.ok(
      !/\.innerHTML\b|\[['"]innerHTML['"]\]/.test(ndSource),
      'nd-analytics.js must never assign or access innerHTML',
    );
  });

  it('sanitizes values, strips non-allowlisted PII keys, and redacts raw search text', () => {
    assert.equal(sanitizeAnalyticsValue('User@Example.com! '), 'user-example.com-');
    assert.equal(sanitizeAnalyticsValue('a'.repeat(100)).length, 64);
    assert.equal(sanitizeAnalyticsValue(NaN), '');
    assert.equal(sanitizeAnalyticsValue(Infinity), '');
    assert.equal(sanitizeAnalyticsValue(Object.create(null)), '');
    assert.equal(sanitizeAnalyticsValue({ nested: true }), '');
    assert.equal(sanitizeAnalyticsValue(Symbol('s')), '');
    assert.equal(sanitizeAnalyticsValue(() => 'fn'), '');

    const sanitizedNullProtoSearch = sanitizeAnalyticsParams('map_filter_change', {
      filter_type: 'search',
      filter_value: Object.create(null),
    });
    assert.deepEqual(sanitizedNullProtoSearch, {
      filter_type: 'search',
      filter_value: 'cleared',
    });

    const sanitizedSearch = sanitizeAnalyticsParams('map_filter_change', {
      filter_type: 'search',
      filter_value: 'Rue de la Loi 130',
      email: 'leaked@example.com',
      user_id: '12345',
    });
    assert.deepEqual(sanitizedSearch, {
      filter_type: 'search',
      filter_value: 'active',
    });

    const clearedSearch = sanitizeAnalyticsParams('map_filter_change', {
      filter_type: 'search',
      filter_value: '',
    });
    assert.deepEqual(clearedSearch, {
      filter_type: 'search',
      filter_value: 'cleared',
    });

    // Verify trackEvent & setAnalyticsContext forward cleanly and swallow hook errors
    const tracked: Array<{ name: string; params: Record<string, string> }> = [];
    const ctxCalls: Array<Record<string, string>> = [];
    const prevWindow = (globalThis as any).window;
    (globalThis as any).window = {
      ndTrack: (name: string, params: Record<string, string>) => tracked.push({ name, params }),
      ndSetContext: (ctx: Record<string, string>) => ctxCalls.push(ctx),
    };

    try {
      setAnalyticsContext({ ui_lang: 'fr', ui_theme: 'dark', tab_name: 'hotspots' });
      assert.deepEqual(ctxCalls, [{ ui_lang: 'fr', ui_theme: 'dark', tab_name: 'hotspots' }]);

      trackEvent('map_filter_change', {
        filter_type: 'search',
        filter_value: 'my private street search',
      });
      assert.deepEqual(tracked, [
        { name: 'map_filter_change', params: { filter_type: 'search', filter_value: 'active' } },
      ]);

      (globalThis as any).window = {
        ndTrack: () => {
          throw new Error('blocked tracker');
        },
        ndSetContext: () => {
          throw new Error('blocked context');
        },
      };
      assert.doesNotThrow(() => setAnalyticsContext({ ui_lang: 'nl' }));
      assert.doesNotThrow(() => trackEvent('tab_switch', { tab_name: 'dashboard' }));
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = prevWindow;
      }
    }
  });

  it('verifies public/nd-analytics.js consent gate, trilingual banner, ndSetContext, and pushState/popstate SPA tracking', () => {
    const ndSource = fs.readFileSync(ndAnalyticsPath, 'utf8');

    type MockEl = {
      tag: string;
      attrs: Record<string, string>;
      style: { cssText: string };
      children: MockEl[];
      parentNode: MockEl | null;
      textContent: string;
      listeners: Record<string, Array<(...args: any[]) => void>>;
      setAttribute: (k: string, v: string) => void;
      getAttribute: (k: string) => string | null;
      appendChild: (child: MockEl) => MockEl;
      removeChild: (child: MockEl) => void;
      addEventListener: (ev: string, fn: (...args: any[]) => void) => void;
      click: () => void;
      closest: () => null;
    };

    function createMockEl(tag: string): MockEl {
      const el: MockEl = {
        tag,
        attrs: {},
        style: { cssText: '' },
        children: [],
        parentNode: null,
        textContent: '',
        listeners: {},
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        getAttribute(k) {
          return this.attrs[k] ?? null;
        },
        appendChild(child) {
          child.parentNode = this;
          this.children.push(child);
          return child;
        },
        removeChild(child) {
          const idx = this.children.indexOf(child);
          if (idx >= 0) {
            this.children.splice(idx, 1);
            child.parentNode = null;
          }
        },
        addEventListener(ev, fn) {
          (this.listeners[ev] = this.listeners[ev] || []).push(fn);
        },
        click() {
          for (const fn of this.listeners.click || []) fn({});
        },
        closest() {
          return null;
        },
      };
      return el;
    }

    let cookieJar: Record<string, string> = {};
    const body = createMockEl('body');
    const head = createMockEl('head');
    const windowListeners: Record<string, Array<(...args: any[]) => void>> = {};
    const loc = {
      hostname: 'fb.netdev.be',
      pathname: '/dashboard',
      search: '?lang=fr',
      hash: '',
      href: 'https://fb.netdev.be/dashboard?lang=fr',
    };

    const documentMock = {
      documentElement: { lang: 'en', scrollTop: 0, clientHeight: 900, scrollHeight: 1200 },
      body,
      head,
      createElement: (tag: string) => createMockEl(tag),
      querySelector: () => null,
      addEventListener: () => {},
      get cookie() {
        return Object.entries(cookieJar)
          .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
          .join('; ');
      },
      set cookie(raw: string) {
        const [pair] = raw.split(';');
        const eq = pair.indexOf('=');
        if (eq > -1) {
          const k = pair.slice(0, eq).trim();
          const v = decodeURIComponent(pair.slice(eq + 1).trim());
          if (/Max-Age=0\b/i.test(raw) || v === '') {
            delete cookieJar[k];
          } else {
            cookieJar[k] = v;
          }
        }
      },
    };

    const windowMock: any = {
      location: loc,
      localStorage: { getItem: () => 'fr' },
      history: {
        pushState(_state: unknown, _title: string, nextUrl: string) {
          const parsed = new URL(nextUrl, 'https://fb.netdev.be');
          loc.pathname = parsed.pathname;
          loc.search = parsed.search;
          loc.href = parsed.toString();
        },
        replaceState() {},
      },
      addEventListener(ev: string, fn: (...args: any[]) => void) {
        (windowListeners[ev] = windowListeners[ev] || []).push(fn);
      },
    };
    windowMock.window = windowMock;

    const sandbox: any = {
      window: windowMock,
      document: documentMock,
      URL,
      Date,
      RegExp,
      Object,
      String,
      encodeURIComponent,
      decodeURIComponent,
    };

    vm.runInNewContext(ndSource, sandbox);

    // 1. Basic Consent Mode v2: zero gtag requests before Accept
    assert.equal(windowMock.dataLayer.length, 0, 'No GA4 calls allowed before Accept');
    assert.equal(body.children.length, 1, 'Cookie banner should be mounted');
    const banner = body.children[0];
    assert.equal(banner.attrs['aria-label'], 'Consentement aux cookies');
    const declineBtn = banner.children[1].children[0];
    const acceptBtn = banner.children[1].children[1];
    assert.equal(declineBtn.textContent, 'Refuser');
    assert.equal(acceptBtn.textContent, 'Accepter');

    // 2. Live trilingual update via window.ndSetLang('nl') while banner is open
    windowMock.ndSetLang('nl');
    assert.equal(banner.attrs['aria-label'], 'Cookievoorkeuren');
    assert.equal(declineBtn.textContent, 'Weigeren');
    assert.equal(acceptBtn.textContent, 'Accepteren');

    // 3. Accept consent -> sets cookie, boots gtag, fires consent_choice
    acceptBtn.click();
    assert.equal(cookieJar.nd_consent, 'granted');
    assert.equal(body.children.length, 0, 'Banner dismissed on Accept');

    const eventsBeforeNav = windowMock.dataLayer
      .filter((args: IArguments) => args[0] === 'event')
      .map((args: IArguments) => ({ name: args[1], params: args[2] }));
    const consentEv = eventsBeforeNav.find((e: any) => e.name === 'consent_choice');
    assert.ok(consentEv, 'consent_choice event must fire immediately after Accept');
    assert.equal(consentEv.params.consent_state, 'granted');
    assert.equal(consentEv.params.ui_lang, 'nl');

    // 4. window.ndSetContext + zero-PII search sanitization
    windowMock.ndSetContext({ ui_lang: 'fr', ui_theme: 'dark', tab_name: 'hotspots' });
    windowMock.ndTrack('map_filter_change', {
      filter_type: 'search',
      filter_value: 'Avenue Louise 250',
      secret_pii: 'do-not-log',
    });

    const filterEv = windowMock.dataLayer
      .filter((args: IArguments) => args[0] === 'event' && args[1] === 'map_filter_change')
      .pop();
    assert.ok(filterEv);
    assert.equal(filterEv[2].ui_lang, 'fr');
    assert.equal(filterEv[2].ui_theme, 'dark');
    assert.equal(filterEv[2].tab_name, 'hotspots');
    assert.equal(filterEv[2].filter_value, 'active');
    assert.equal(filterEv[2].secret_pii, undefined);

    // 5. Deduplicated SPA page_view on pushState and popstate
    windowMock.history.pushState({}, '', '/map?tab=hotspots');
    windowMock.history.pushState({}, '', '/map?tab=hotspots'); // duplicate path ignored
    loc.pathname = '/stats';
    for (const fn of windowListeners.popstate || []) fn({});
    for (const fn of windowListeners.popstate || []) fn({}); // duplicate popstate ignored

    const pageViews = Array.from(
      windowMock.dataLayer
        .filter((args: IArguments) => args[0] === 'event' && args[1] === 'page_view')
        .map((args: IArguments) => args[2].page_path),
    );
    assert.deepEqual(pageViews, ['/dashboard', '/map', '/stats']);
  });

  it('verifies public/sw.js v4 cache bump, bounded API cache & bypass patterns and dead public/gtag-init.js removal', () => {
    assert.equal(fs.existsSync(deadGtagPath), false, 'public/gtag-init.js must be removed');
    const swSource = fs.readFileSync(swPath, 'utf8');
    assert.match(swSource, /fb-bxl-static-v4/);
    assert.match(swSource, /fb-bxl-api-v4/);
    assert.match(swSource, /MAX_API_CACHE_ENTRIES/);
    assert.match(swSource, /API_CACHE_MAX_AGE_MS/);
    assert.match(swSource, /nd-analytics\\\.js/);
    assert.match(swSource, /sw\\\.js/);
  });

  it('verifies nd-analytics.js v4.3 LCP-safe deferred boot, RFC 9116 security.txt, and hardened firebase.json', () => {
    const ndSource = fs.readFileSync(ndAnalyticsPath, 'utf8');
    assert.match(ndSource, /scheduleBoot/);
    assert.match(ndSource, /requestIdleCallback/);

    const secTxt = fs.readFileSync(
      path.join(repoRoot, 'public', '.well-known', 'security.txt'),
      'utf8',
    );
    assert.match(secTxt, /Contact:\s*mailto:security@netdev\.be/);
    assert.match(secTxt, /Canonical:\s*https:\/\/fb\.netdev\.be\/\.well-known\/security\.txt/);

    const fbCfg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'firebase.json'), 'utf8'));
    const headerRules = fbCfg.hosting[0].headers as Array<{
      source: string;
      headers: Array<{ key: string; value: string }>;
    }>;
    const wildcardIdx = headerRules.findIndex((r) => r.source === '**');
    const analyticsIdx = headerRules.findIndex((r) => r.source === '/nd-analytics.js');
    const secIdx = headerRules.findIndex((r) => r.source === '/.well-known/security.txt');
    assert.ok(wildcardIdx >= 0 && analyticsIdx > wildcardIdx, '/nd-analytics.js must follow **');
    assert.ok(secIdx >= 0, '/.well-known/security.txt header rule must exist');

    const wildcardHeaders = Object.fromEntries(
      headerRules[wildcardIdx].headers.map((h) => [h.key, h.value]),
    );
    assert.equal(wildcardHeaders['Cross-Origin-Resource-Policy'], 'same-origin');
    const wildcardCsp = wildcardHeaders['Content-Security-Policy'] ?? '';
    const scriptSrc = /script-src\s+([^;]+)/i.exec(wildcardCsp)?.[1] ?? '';
    assert.ok(!scriptSrc.includes("'unsafe-inline'"), 'script-src must not allow unsafe-inline');
    assert.ok(!scriptSrc.includes('unpkg.com'), 'script-src must not allow unpkg.com');
    assert.doesNotMatch(wildcardCsp, /\bstyle-src\s/i, 'legacy style-src directive must be split into style-src-elem/style-src-attr');
    const styleSrcElem = /style-src-elem\s+([^;]+)/i.exec(wildcardCsp)?.[1] ?? '';
    assert.ok(styleSrcElem.includes("'self'"), 'style-src-elem must include self');
    assert.ok(!styleSrcElem.includes('fonts.googleapis.com'), 'style-src-elem must not include unused Google Fonts');
    assert.ok(!styleSrcElem.includes('unpkg.com'), 'style-src-elem must not include unpkg.com');
    assert.ok(!styleSrcElem.includes("'unsafe-inline'"), 'style-src-elem must not allow unsafe-inline');
    const styleSrcAttr = /style-src-attr\s+([^;]+)/i.exec(wildcardCsp)?.[1] ?? '';
    assert.equal(styleSrcAttr.trim(), "'unsafe-inline'");
    assert.match(wildcardCsp, /worker-src\s+'self'/i);
    assert.match(wildcardCsp, /manifest-src\s+'self'/i);

    const swaggerHtml = renderSwaggerHtml();
    assert.ok(!swaggerHtml.includes('<style'), 'renderSwaggerHtml() must not emit inline <style>');
    assert.match(swaggerHtml, /\/api-docs\/swagger\.css/);
    assert.match(swaggerHtml, /\/vendor\/swagger-ui\/swagger-ui\.css/);

    const docsTabSrc = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'DocsTab.tsx'), 'utf8');
    assert.ok(!docsTabSrc.includes('<style'), 'DocsTab.tsx must not inject inline <style>');
    assert.ok(!docsTabSrc.includes('unpkg.com'), 'DocsTab.tsx must not reference unpkg.com');
  });
});
