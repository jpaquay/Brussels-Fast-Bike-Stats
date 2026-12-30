import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import App from "../src/App";
import { I18nProvider } from "../src/i18n/useI18n";
import { translate, type SupportedLang } from "../src/i18n/translations";
import type { BrusselsWeatherReport } from "../src/services/weatherEngine";

const SWR_BIKES_KEY = "fb_swr_bikes_v1";
const SWR_WEATHER_KEY = "fb_swr_weather_v1";

function makeMockStorage(entries: Record<string, string> = {}, shouldThrow = false): Storage {
  return {
    get length() {
      return Object.keys(entries).length;
    },
    clear() {},
    getItem(key: string) {
      if (shouldThrow) throw new Error("SecurityError: storage blocked");
      return Object.prototype.hasOwnProperty.call(entries, key) ? entries[key] : null;
    },
    key() {
      return null;
    },
    removeItem() {},
    setItem() {
      if (shouldThrow) throw new Error("QuotaExceededError");
    },
  };
}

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
        Object.defineProperty(globalObj, key, { value: undefined, configurable: true, writable: true });
      }
    } else {
      Object.defineProperty(globalObj, key, { value, configurable: true, writable: true });
    }
  }
  try {
    return fn();
  } finally {
    for (const [key, { had, descriptor }] of saved.entries()) {
      if (!had) {
        delete globalObj[key];
      } else if (descriptor) {
        Object.defineProperty(globalObj, key, descriptor);
      }
    }
  }
}

function renderApp(options?: {
  pathname?: string;
  search?: string;
  storage?: Record<string, string>;
  storageThrows?: boolean;
  onLine?: boolean;
  lang?: SupportedLang;
  ssr?: boolean;
}): string {
  const node = React.createElement(I18nProvider, null, React.createElement(App));

  if (options?.ssr) {
    return withGlobals({ window: undefined, navigator: undefined }, () => renderToStaticMarkup(node));
  }

  const pathname = options?.pathname ?? "/";
  let search = options?.search ?? "";
  if (options?.lang) {
    const params = new URLSearchParams(search);
    params.set("lang", options.lang);
    search = `?${params.toString()}`;
  }
  const mockWindow = {
    location: {
      pathname,
      search,
      href: `https://fb.netdev.be${pathname}${search}`,
      hash: "",
    },
    localStorage: makeMockStorage(options?.storage ?? {}, options?.storageThrows ?? false),
    history: {
      pushState: () => {},
      replaceState: () => {},
    },
  };
  const mockNavigator = {
    onLine: options?.onLine ?? true,
  };

  return withGlobals({ window: mockWindow, navigator: mockNavigator }, () => renderToStaticMarkup(node));
}

function extractNavActivePaths(html: string): string[] {
  const navMatch = html.match(/<nav\b[\s\S]*?<\/nav>/);
  assert.ok(navMatch, "Expected <nav> landmark in App markup");
  const links = [...navMatch[0].matchAll(/<a\b([^>]*)>/g)];
  assert.equal(links.length, 5, "Expected exactly 5 top-level navigation tabs");
  return links
    .filter(([, attrs]) => /aria-current="page"/.test(attrs))
    .map(([, attrs]) => {
      const href = attrs.match(/href="([^"]+)"/);
      return href ? href[1] : "";
    });
}

const SAMPLE_BIKE_DATA = {
  CB1142: { day_cnt: 5210, hour_cnt: 420, year_cnt: 1245000, cnt_time: "2026-07-28T16:15:00+02:00" },
  CB1101: { day_cnt: 4890, hour_cnt: 390, year_cnt: 1180000, cnt_time: "2026-07-28T16:15:00+02:00" },
  CJM90: { day_cnt: 4780, hour_cnt: 375, year_cnt: 1120000, cnt_time: "2026-07-28T16:15:00+02:00" },
};

const SAMPLE_WEATHER: BrusselsWeatherReport = {
  city: "Brussels, Belgium",
  temperature: 21.5,
  apparentTemperature: 21.0,
  humidity: 45,
  windSpeed: 9.5,
  windGusts: 16.0,
  rain: 0,
  precipitation: 0,
  cloudCover: 20,
  weatherCode: 1,
  isDay: true,
  condition: "Sunny & Excellent",
  impactPct: "+24%",
  rideabilityScore: 92,
  rideabilityTier: "Optimal",
  bestRideWindow: {
    startTime: "2026-07-28T15:00",
    endTime: "2026-07-28T17:00",
    startLabel: "15:00",
    endLabel: "17:00",
    score: 94,
    tier: "Optimal",
    avgTemperature: 22.1,
    maxPrecipitationProbability: 5,
    maxWindGusts: 16,
    summary: "15:00–17:00 (Optimal)",
  },
  gearTips: ["Optimal Brussels cycling kit — standard commuter gear and sunglasses are ideal for today's ride."],
  hourly: [],
  updatedAt: "2026-07-28T16:00",
  source: "live",
  stale: false,
};

describe("src/App.tsx: Tab routing, URL deep-links, SWR cache resilience & a11y flows", () => {
  it("resolves all 5 navigation tabs from pathnames and query params with strict aria-current='page'", () => {
    const cases: Array<{ pathname: string; search?: string; expectedHref: string }> = [
      { pathname: "/", expectedHref: "/dashboard" },
      { pathname: "/dashboard", expectedHref: "/dashboard" },
      { pathname: "/unknown-route", expectedHref: "/dashboard" },
      { pathname: "/map", expectedHref: "/map" },
      { pathname: "/hotspots", expectedHref: "/map" },
      { pathname: "/stats", expectedHref: "/stats" },
      { pathname: "/analytics", expectedHref: "/stats" },
      { pathname: "/help", expectedHref: "/help" },
      { pathname: "/docs", expectedHref: "/docs" },
      { pathname: "/api-docs", expectedHref: "/docs" },
      { pathname: "/", search: "?tab=map", expectedHref: "/map" },
      { pathname: "/", search: "?tab=hotspots", expectedHref: "/map" },
      { pathname: "/", search: "?tab=stats", expectedHref: "/stats" },
      { pathname: "/", search: "?tab=analytics", expectedHref: "/stats" },
      { pathname: "/", search: "?tab=help", expectedHref: "/help" },
      { pathname: "/", search: "?tab=docs", expectedHref: "/docs" },
      { pathname: "/", search: "?tab=api-docs", expectedHref: "/docs" },
      { pathname: "/", search: "?tab=dashboard", expectedHref: "/dashboard" },
      // Query param takes precedence over pathname alias
      { pathname: "/map", search: "?tab=DOCS", expectedHref: "/docs" },
      { pathname: "/docs", search: "?tab=%20stats%20", expectedHref: "/stats" },
    ];

    for (const tc of cases) {
      const html = renderApp({ pathname: tc.pathname, search: tc.search });
      assert.deepEqual(
        extractNavActivePaths(html),
        [tc.expectedHref],
        `Expected active tab ${tc.expectedHref} for ${tc.pathname}${tc.search ?? ""}`,
      );
    }
  });

  it("renders lazily-suspended tab skeleton with role='status' when non-dashboard tab is selected in SSR", () => {
    const html = renderApp({ pathname: "/docs" });
    assert.match(html, /role="status"/);
    assert.match(html, /aria-label="Loading"/);
  });

  it("sanitizes ?station and ?compare deep-link params and renders compare banner only for valid IDs", () => {
    const now = Date.now();
    const storage = {
      [SWR_BIKES_KEY]: JSON.stringify({
        savedAt: now,
        payload: { data: SAMPLE_BIKE_DATA, observedAt: "2026-07-28T16:15:00+02:00" },
      }),
    };

    const validHtml = renderApp({
      pathname: "/dashboard",
      search: "?station=%20cb1142%20&compare=cb1101",
      storage,
    });
    assert.match(validHtml, /CB1142/);
    assert.match(validHtml, /CB1101/);
    assert.match(validHtml, /Comparing CB1142 vs CB1101/i);
    assert.match(validHtml, /Inspect Details/);

    // Invalid / traversal-like params must be silently dropped
    const invalidHtml = renderApp({
      pathname: "/dashboard",
      search: "?station=../../etc/passwd&compare=INVALID99",
      storage,
    });
    assert.doesNotMatch(invalidHtml, /INVALID99/);
    assert.doesNotMatch(invalidHtml, /\.\.\/\.\./);
    assert.doesNotMatch(invalidHtml, /Inspect Details/);
  });

  it("hydrates valid fresh SWR caches and safely ignores expired, corrupt, or blocked localStorage", () => {
    const now = Date.now();

    const freshHtml = renderApp({
      storage: {
        [SWR_BIKES_KEY]: JSON.stringify({
          savedAt: now - 60_000,
          payload: { data: SAMPLE_BIKE_DATA, observedAt: "2026-07-28T16:15:00+02:00" },
        }),
        [SWR_WEATHER_KEY]: JSON.stringify({
          savedAt: now - 60_000,
          payload: SAMPLE_WEATHER,
        }),
      },
    });
    assert.match(freshHtml, /21\.5/);
    assert.match(freshHtml, /CB1142/);
    assert.match(freshHtml, /5,210|5\.210/);
    assert.match(freshHtml, /2026-07-28T16:15:00\+02:00/);
    assert.doesNotMatch(freshHtml, /offline|stale/i);

    const invalidStorages: Array<{ name: string; storage?: Record<string, string>; throws?: boolean }> = [
      {
        name: "expired (>6h)",
        storage: {
          [SWR_BIKES_KEY]: JSON.stringify({ savedAt: now - 7 * 60 * 60 * 1000, payload: { data: SAMPLE_BIKE_DATA } }),
          [SWR_WEATHER_KEY]: JSON.stringify({ savedAt: now - 7 * 60 * 60 * 1000, payload: SAMPLE_WEATHER }),
        },
      },
      {
        name: "malformed JSON",
        storage: { [SWR_BIKES_KEY]: "{not-json", [SWR_WEATHER_KEY]: "undefined" },
      },
      {
        name: "array/null/primitive payload",
        storage: {
          [SWR_BIKES_KEY]: JSON.stringify({ savedAt: now, payload: [1, 2, 3] }),
          [SWR_WEATHER_KEY]: JSON.stringify({ savedAt: now, payload: null }),
        },
      },
      {
        name: "non-finite savedAt",
        storage: {
          [SWR_BIKES_KEY]: JSON.stringify({ savedAt: "now", payload: { data: SAMPLE_BIKE_DATA } }),
        },
      },
      {
        name: "throwing localStorage",
        throws: true,
      },
    ];

    for (const tc of invalidStorages) {
      const html = renderApp({ storage: tc.storage, storageThrows: tc.throws });
      assert.match(html, /id="main-content"/, `App should render cleanly with ${tc.name}`);
      assert.doesNotMatch(html, /2026-07-28T16:15:00\+02:00/, `Expired/corrupt cache must not hydrate for ${tc.name}`);
    }
  });

  it("displays accessible offline and stale-weather status banners with retry control", () => {
    const offlineHtml = renderApp({ onLine: false });
    assert.match(offlineHtml, /role="status"/);
    assert.match(offlineHtml, /aria-live="polite"/);
    assert.match(offlineHtml, new RegExp(translate("en", "staleDataOffline").slice(0, 20)));
    assert.match(offlineHtml, new RegExp(translate("en", "staleDataRetry")));

    const staleWeatherHtml = renderApp({
      storage: {
        [SWR_WEATHER_KEY]: JSON.stringify({
          savedAt: Date.now(),
          payload: { ...SAMPLE_WEATHER, stale: true, source: "fallback" },
        }),
      },
    });
    assert.match(staleWeatherHtml, /role="status"/);
    assert.match(staleWeatherHtml, new RegExp(translate("en", "staleWeatherBanner").slice(0, 20)));
  });

  it("enforces core WCAG landmarks, aria-pressed states, progressbar bounds, dialog semantics & 4-item footer", () => {
    const html = renderApp({ ssr: false });

    // Skip link & main landmark
    assert.match(html, /href="#main-content"/);
    assert.match(html, /<main id="main-content" tabindex="-1"/);
    assert.match(html, /<header\b/);
    assert.match(html, /<footer\b/);

    // Progressbar semantics
    const progressMatch = html.match(/role="progressbar"[^>]*>/);
    assert.ok(progressMatch, "Expected progressbar role on target progress strip");
    assert.match(progressMatch[0], /aria-valuemin="0"/);
    assert.match(progressMatch[0], /aria-valuemax="100"/);
    const valMatch = progressMatch[0].match(/aria-valuenow="(\d+)"/);
    assert.ok(valMatch);
    const valNow = Number(valMatch[1]);
    assert.ok(valNow >= 0 && valNow <= 100);

    // Language switcher group has exactly one active aria-pressed button
    const langGroupMatch = html.match(/<div role="group"[^>]*>([\s\S]*?)<\/div>/);
    assert.ok(langGroupMatch, "Expected language switcher role='group'");
    const pressedLangs = langGroupMatch[1].match(/aria-pressed="true"/g) || [];
    assert.equal(pressedLangs.length, 1);

    // Stream toggle defaults to OFF (aria-pressed="false")
    assert.match(html, /aria-pressed="false"[^>]*>[\s\S]*?OFF/);

    // Native privacy <dialog> semantics
    assert.match(html, /<dialog\b[^>]*aria-modal="true"[^>]*aria-labelledby="fb-privacy-dialog-title"/);
    assert.match(html, /id="fb-privacy-dialog-title"/);

    // 18 fallback stations rendered in both header & mobile selects and station grid
    assert.equal((html.match(/<article\b/g) || []).length, 18);

    // Lean 4-item OSS footer including consent prefs hook
    const footerMatch = html.match(/<footer\b[\s\S]*?<\/footer>/);
    assert.ok(footerMatch);
    assert.match(footerMatch[0], /github\.com\/jpaquay\/Brussels-Fast-Bike-Stats/);
    assert.match(footerMatch[0], /web3\.netdev\.be/);
    assert.match(footerMatch[0], /data-nd-consent="1"/);
  });

  it("renders cleanly across EN, FR, NL locales and pure SSR (undefined window/navigator)", () => {
    const ssrHtml = renderApp({ ssr: true });
    assert.deepEqual(extractNavActivePaths(ssrHtml), ["/dashboard"]);
    assert.match(ssrHtml, /id="main-content"/);

    const unescapeHtml = (s: string) =>
      s
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#x27;/g, "'");

    for (const lang of ["en", "fr", "nl"] as const) {
      const html = unescapeHtml(renderApp({ lang, pathname: "/dashboard" }));
      assert.ok(html.includes(translate(lang, "navDashboard")), `Missing dashboard label for ${lang}`);
      assert.ok(html.includes(translate(lang, "navMap")), `Missing map label for ${lang}`);
      assert.ok(html.includes(translate(lang, "navStats")), `Missing stats label for ${lang}`);
      assert.ok(html.includes(translate(lang, "footerPrivacy")), `Missing footer privacy label for ${lang}`);
    }
  });
});
