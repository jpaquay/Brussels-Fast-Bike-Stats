import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import viteConfigFn from '../vite.config';
import {
  normalizeBaseUrl,
  clampTimeoutMs,
  parseCliArgs,
  isCacheControlSane,
  runLiveSiteAudit,
  formatMarkdownReport,
  formatTextReport,
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  type AuditReport,
} from '../scripts/audit_live_site.ts';
import type {
  CorridorIntelligenceReport,
  AggregatedStatsResponse,
  LiveCounterReading,
  TelemetryFreshness,
} from '../src/types';

// ---------------------------------------------------------------------------
// 1. src/types.ts Type Conformity & Runtime Guard Helpers
// ---------------------------------------------------------------------------

function isValidCorridorId(id: unknown): boolean {
  return [
    'eu-quarter',
    'canal-axis',
    'pentagon',
    'sonian-forest',
    'ixelles-ulb',
    'woluwe-east',
  ].includes(id as string);
}

function validateCorridorIntelligenceReport(data: unknown): data is CorridorIntelligenceReport {
  if (!data || typeof data !== 'object') return false;
  const rep = data as CorridorIntelligenceReport;
  return (
    typeof rep.generatedAt === 'string' &&
    typeof rep.seasonalFactor === 'number' &&
    rep.networkTotals !== null &&
    typeof rep.networkTotals === 'object' &&
    typeof rep.networkTotals.dayCount === 'number' &&
    Array.isArray(rep.corridors) &&
    Array.isArray(rep.stations) &&
    Array.isArray(rep.topMovers)
  );
}

function validateAggregatedStatsResponse(data: unknown): data is AggregatedStatsResponse {
  if (!data || typeof data !== 'object') return false;
  const stats = data as AggregatedStatsResponse;
  return (
    typeof stats.schemaVersion === 'string' &&
    typeof stats.currentYear === 'number' &&
    Array.isArray(stats.perYearTotals) &&
    Array.isArray(stats.dottedScatterData)
  );
}

describe('[BFBS-HARDEN-R67] src/types.ts Type Conformity & Runtime Guards', () => {
  it('validates CorridorIntelligenceReport structural conformity and corridor IDs', () => {
    const mockReport: CorridorIntelligenceReport = {
      generatedAt: '2026-07-01T10:00:00Z',
      seasonalFactor: 1.15,
      networkTotals: {
        dayCount: 15420,
        hourCount: 1240,
        baselineDayCount: 14000,
        deltaPct: 10.1,
        status: 'surge',
        activeStations: 18,
        totalStations: 18,
      },
      ecoImpact: {
        totalPassages: 15420,
        avgTripKm: 3.5,
        co2GramsPerKm: 171,
        estimatedKmCycled: 53970,
        co2AvoidedKg: 9228.87,
        co2AvoidedTonnes: 9.23,
        carCommutesAvoided: 3828,
      },
      corridors: [
        {
          corridor: 'eu-quarter',
          name: 'EU Quarter Axis',
          description: 'European district cycling corridor',
          color: '#3b82f6',
          stationCount: 3,
          activeStationCount: 3,
          totalDayCount: 4500,
          totalHourCount: 380,
          baselineDayCount: 4000,
          deltaPct: 12.5,
          status: 'surge',
          avgSpeedKmh: 18.5,
          ecoImpact: {
            totalPassages: 4500,
            avgTripKm: 3.5,
            co2GramsPerKm: 171,
            estimatedKmCycled: 15750,
            co2AvoidedKg: 2693.25,
            co2AvoidedTonnes: 2.69,
            carCommutesAvoided: 1117,
          },
          topStation: null,
          stations: [],
        },
      ],
      stations: [],
      topMovers: [],
    };

    assert.equal(validateCorridorIntelligenceReport(mockReport), true);
    assert.equal(isValidCorridorId(mockReport.corridors[0].corridor), true);
    assert.equal(isValidCorridorId('invalid-corridor'), false);
    assert.equal(validateCorridorIntelligenceReport(null), false);
    assert.equal(validateCorridorIntelligenceReport({ generatedAt: 123 }), false);
  });

  it('validates AggregatedStatsResponse structural conformity', () => {
    const mockStats: AggregatedStatsResponse = {
      schemaVersion: '1.0',
      source: 'live',
      fetchedAt: '2026-07-01T10:00:00Z',
      freshness: {
        source: 'live',
        fetchedAt: '2026-07-01T10:00:00Z',
        ttlSeconds: 300,
      },
      asOfDate: '2026-07-01',
      lastRefreshedAt: '2026-07-01T10:00:00Z',
      ttlSeconds: 300,
      currentYear: 2026,
      currentMonthIdx: 6,
      currentMonthName: 'July',
      currentDay: 1,
      currentMonthMtd: 45000,
      currentMonthFullPace: 140000,
      completedMonthsSum: 300000,
      ytdRangeLabel: 'Jan - Jul 2026',
      ytdTotal: 345000,
      projectedFullYear: 600000,
      yoyGrowthPct: '+5.4%',
      dottedScatterData: [],
      perYearTotals: [
        { year: '2025', total: 580000, fill: '#10b981' },
        { year: '2026', total: 345000, projected: 600000, fill: '#3b82f6' },
      ],
      topRecordDays: [{ date: '2026-06-15', count: 4200 }],
      dayOfWeekAverage: [{ day: 'Mon', count: 3500, fill: '#3b82f6' }],
      weekdayAvg: 3400,
      weekendAvg: 2100,
    };

    assert.equal(validateAggregatedStatsResponse(mockStats), true);
    assert.equal(validateAggregatedStatsResponse({ schemaVersion: '1.0' }), false);
  });

  it('validates partial types such as LiveCounterReading and TelemetryFreshness', () => {
    const reading: LiveCounterReading = {
      day_cnt: 1250,
      hour_cnt: 85,
      year_cnt: 25000,
      cnt_time: '2026-07-01 10:00:00',
      status: 'active',
    };
    assert.equal(reading.day_cnt, 1250);

    const freshness: TelemetryFreshness = {
      source: 'disk',
      fetchedAt: '2026-07-01T09:00:00Z',
      stale: false,
      ttlSeconds: 600,
    };
    assert.equal(freshness.source, 'disk');
  });
});

// ---------------------------------------------------------------------------
// 2. vite.config.ts ESM & manualChunks Hardening
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R67] vite.config.ts ESM & manualChunks Hardening', () => {
  it('evaluates configuration under DISABLE_HMR variations and returns expected build options', () => {
    const prevHmr = process.env.DISABLE_HMR;
    try {
      process.env.DISABLE_HMR = 'true';
      const configTrue = typeof viteConfigFn === 'function'
        ? viteConfigFn({ mode: 'production', command: 'build' })
        : viteConfigFn;
      assert.equal(configTrue.server?.hmr, false);
      assert.equal(configTrue.server?.watch, null);

      process.env.DISABLE_HMR = 'false';
      const configFalse = typeof viteConfigFn === 'function'
        ? viteConfigFn({ mode: 'development', command: 'serve' })
        : viteConfigFn;
      assert.equal(configFalse.server?.hmr, true);
      assert.deepEqual(configFalse.server?.watch, {});
    } finally {
      if (prevHmr !== undefined) {
        process.env.DISABLE_HMR = prevHmr;
      } else {
        delete process.env.DISABLE_HMR;
      }
    }
  });

  it('manualChunks function correctly classifies vendor libraries and ignores app source or unrelated packages', () => {
    const config = typeof viteConfigFn === 'function'
      ? viteConfigFn({ mode: 'production', command: 'build' })
      : viteConfigFn;

    const output = config.build?.rollupOptions?.output;
    assert.ok(output && !Array.isArray(output));
    const manualChunks = output.manualChunks;
    assert.equal(typeof manualChunks, 'function');
    const split = manualChunks as (id: unknown) => string | undefined;

    // Edge / non-string inputs
    assert.equal(split(null), undefined);
    assert.equal(split(undefined), undefined);
    assert.equal(split(12345), undefined);
    assert.equal(split({}), undefined);

    // App source paths containing "node_modules" as substring in directory names
    assert.equal(split('/workspace/src/my_node_modules_helper/react/index.ts'), undefined);
    assert.equal(split('C:\\workspace\\src\\components\\node_modules_test\\index.js'), undefined);

    // Vendor react chunks
    assert.equal(split('/workspace/node_modules/react/index.js'), 'vendor-react');
    assert.equal(split('/workspace/node_modules/react-dom/client.js'), 'vendor-react');
    assert.equal(split('/workspace/node_modules/scheduler/index.js'), 'vendor-react');

    // Vendor maps chunks
    assert.equal(split('/workspace/node_modules/leaflet/dist/leaflet.js'), 'vendor-maps');
    assert.equal(split('/workspace/node_modules/react-leaflet/lib/index.js'), 'vendor-maps');

    // Vendor charts chunks
    assert.equal(split('/workspace/node_modules/recharts/es6/index.js'), 'vendor-charts');
    assert.equal(split('/workspace/node_modules/d3-scale/src/index.js'), 'vendor-charts');
    assert.equal(split('/workspace/node_modules/victory-vendor/lib/index.js'), 'vendor-charts');

    // Vendor markdown chunks
    assert.equal(split('/workspace/node_modules/react-markdown/index.js'), 'vendor-markdown');
    assert.equal(split('/workspace/node_modules/remark-gfm/index.js'), 'vendor-markdown');
    assert.equal(split('/workspace/node_modules/rehype-raw/index.js'), 'vendor-markdown');
    assert.equal(split('/workspace/node_modules/mdast-util-to-hast/index.js'), 'vendor-markdown');
    assert.equal(split('/workspace/node_modules/micromark/index.js'), 'vendor-markdown');
    assert.equal(split('/workspace/node_modules/unist-util-visit/index.js'), 'vendor-markdown');
    assert.equal(split('/workspace/node_modules/unified/index.js'), 'vendor-markdown');
    assert.equal(split('/workspace/node_modules/vfile/index.js'), 'vendor-markdown');
    assert.equal(split('/workspace/node_modules/hast-util-to-html/index.js'), 'vendor-markdown');

    // Vendor motion chunks
    assert.equal(split('/workspace/node_modules/motion/dist/index.js'), 'vendor-motion');
    assert.equal(split('/workspace/node_modules/framer-motion/dist/es/index.js'), 'vendor-motion');

    // Unrelated packages
    assert.equal(split('/workspace/node_modules/lodash/lodash.js'), undefined);
    assert.equal(split('/workspace/node_modules/express/index.js'), undefined);
  });
});

// ---------------------------------------------------------------------------
// 3. scripts/audit_live_site.ts CLI, Timeout & Audit Edge Cases
// ---------------------------------------------------------------------------

interface MockRoute {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  throwError?: Error;
}

function createMockFetchForR67(overrides: Record<string, MockRoute> = {}): typeof fetch {
  const routes: Record<string, MockRoute> = {
    "/": {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "strict-transport-security": "max-age=31536000; includeSubDomains",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "content-security-policy": "default-src 'self'",
        "referrer-policy": "strict-origin-when-cross-origin",
        "permissions-policy": "camera=()",
      },
      body: "<!doctype html><html><body>OK</body></html>",
    },
    "/api/healthz": {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
      body: JSON.stringify({ status: "ok", uptime: 100 }),
    },
    "/nd-analytics.js": {
      status: 200,
      headers: {
        "content-type": "application/javascript",
        "cache-control": "public, max-age=300",
      },
      body: "/* analytics */",
    },
    "/sw.js": {
      status: 200,
      headers: {
        "content-type": "application/javascript",
        "cache-control": "no-cache",
      },
      body: "/* sw */",
    },
    "/server.cjs": {
      status: 404,
      headers: { "content-type": "text/html" },
      body: "Not Found",
    },
    "/server.cjs.map": {
      status: 404,
      headers: { "content-type": "text/html" },
      body: "Not Found",
    },
    ...overrides,
  };

  return (async (input: string | URL | Request) => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(urlStr).pathname;
    const route = routes[pathname];
    if (!route) {
      return new Response("Not Found", { status: 404 });
    }
    if (route.throwError) {
      throw route.throwError;
    }
    return new Response(route.body ?? "", {
      status: route.status ?? 200,
      headers: route.headers ?? {},
    });
  }) as typeof fetch;
}

describe('[BFBS-HARDEN-R67] scripts/audit_live_site.ts CLI, Timeout & Audit Edge Cases', () => {
  it('parseCliArgs validates help, formats, timeouts, base-urls, and unknown args', () => {
    const helpOpts = parseCliArgs(['--help']);
    assert.equal(helpOpts.help, true);

    const helpOptsShort = parseCliArgs(['-h']);
    assert.equal(helpOptsShort.help, true);

    const jsonOpts = parseCliArgs(['--json']);
    assert.equal(jsonOpts.format, 'json');

    const mdOpts = parseCliArgs(['--markdown']);
    assert.equal(mdOpts.format, 'markdown');

    const mdOptsShort = parseCliArgs(['--md']);
    assert.equal(mdOptsShort.format, 'markdown');

    const timeoutOpts = parseCliArgs(['--timeout-ms', '5000']);
    assert.equal(timeoutOpts.timeoutMs, 5000);

    const timeoutEqOpts = parseCliArgs(['--timeout-ms=6000']);
    assert.equal(timeoutEqOpts.timeoutMs, 6000);

    const baseUrlEqOpts = parseCliArgs(['--base-url=https://example.com']);
    assert.equal(baseUrlEqOpts.baseUrl, 'https://example.com');

    assert.throws(() => parseCliArgs(['--base-url']), /Missing value for --base-url/);
    assert.throws(() => parseCliArgs(['--timeout-ms']), /Missing value for --timeout-ms/);
    assert.throws(() => parseCliArgs(['--timeout-ms', 'abc']), /Invalid --timeout-ms value/);
    assert.throws(() => parseCliArgs(['--timeout-ms=xyz']), /Invalid --timeout-ms value/);
    assert.throws(() => parseCliArgs(['--unknown-flag']), /Unknown argument/);
    assert.throws(() => parseCliArgs(['--base-url', 'ftp://example.com']), /Unsupported protocol/);
  });

  it('clampTimeoutMs enforces hard min and max bounds and handles non-finite inputs', () => {
    assert.equal(clampTimeoutMs(500), MIN_TIMEOUT_MS);
    assert.equal(clampTimeoutMs(50_000), MAX_TIMEOUT_MS);
    assert.equal(clampTimeoutMs(NaN), DEFAULT_TIMEOUT_MS);
    assert.equal(clampTimeoutMs(Infinity), DEFAULT_TIMEOUT_MS);
    assert.equal(clampTimeoutMs(-100), DEFAULT_TIMEOUT_MS);
    assert.equal(clampTimeoutMs(7500), 7500);
  });

  it('isCacheControlSane detects immutable, invalid max-age values, and exceeds threshold', () => {
    assert.equal(isCacheControlSane(null, 3600).ok, true);
    assert.equal(isCacheControlSane('   ', 3600).ok, true);
    assert.equal(isCacheControlSane('public, max-age=31536000, immutable', 86400).ok, false);
    assert.equal(isCacheControlSane('public, max-age=abc', 86400).ok, false);
    assert.equal(isCacheControlSane('public, max-age=90000', 86400).ok, false);
    assert.equal(isCacheControlSane('public, max-age="300"', 86400).ok, true);
  });

  it('runs full live site audit successfully with mock fetch and tests text/markdown formatters', async () => {
    const report = await runLiveSiteAudit({
      baseUrl: 'https://fb.netdev.be',
      timeoutMs: 3000,
      fetchImpl: createMockFetchForR67(),
    });

    assert.equal(report.passed, true);
    assert.equal(report.summary.failed, 0);

    const md = formatMarkdownReport(report);
    assert.match(md, /## Live Site Audit — https:\/\/fb\.netdev\.be \(PASS\)/);

    const txt = formatTextReport(report);
    assert.match(txt, /Live Site Audit: https:\/\/fb\.netdev\.be \[PASS\]/);
  });

  it('flags failed audit checks in text and markdown reports', async () => {
    const report = await runLiveSiteAudit({
      baseUrl: 'https://fb.netdev.be',
      fetchImpl: createMockFetchForR67({
        '/api/healthz': {
          status: 500,
          headers: { 'content-type': 'text/html' },
          body: 'Internal Server Error',
        },
      }),
    });

    assert.equal(report.passed, false);
    assert.ok(report.summary.failed > 0);

    const md = formatMarkdownReport(report);
    assert.match(md, /\(FAIL\)/);
  });
});
