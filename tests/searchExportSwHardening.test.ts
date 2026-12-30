import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { register } from 'node:module';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'hardening-test-key';
process.env.ADMIN_API_TOKEN = 'hardening-test-admin';

// Minimal virtual stubs so MapTab can be imported under `node --import tsx --test`.
const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:sesh-react-leaflet';
const STUB_LEAFLET = 'virtual:sesh-leaflet';
const STUB_CSS = 'virtual:sesh-css';

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: STUB_REACT_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet') return { url: STUB_LEAFLET, shortCircuit: true };
  if (specifier.endsWith('.css')) return { url: STUB_CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === STUB_CSS) return { format: 'module', shortCircuit: true, source: 'export default {};' };
  if (url === STUB_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export default { divIcon(options) { return { ...options }; } };',
    };
  }
  if (url === STUB_REACT_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        function makeStub() { return function Stub() { return null; }; }
        export const MapContainer = makeStub();
        export const TileLayer = makeStub();
        export const Marker = makeStub();
        export const Popup = makeStub();
        export const CircleMarker = makeStub();
      \`,
    };
  }
  return nextLoad(url, context);
}
`;

register('data:text/javascript,' + encodeURIComponent(STUB_LOADER));

import { STATIONS } from '../src/data/stations';
import {
  computeCorridorIntelligence,
  escapeCsvField,
  formatCorridorReportAsCsv,
  formatCorridorReportAsJson,
  formatCorridorsSummaryAsCsv,
  neutralizeCsvFormula,
} from '../src/services/corridorIntelligence';
import { buildHistoricalSeriesCsv } from '../src/components/AnalyticsTab';
import { buildStationHistoryCsv } from '../src/components/CounterDetails';
const { sanitizeCsvCell } = await import('../server.ts');
const { filterStations, normalizeSearchText } = await import('../src/components/MapTab');

const PUBLIC_DIR = path.join(process.cwd(), 'public');
const SW_PATH = path.join(PUBLIC_DIR, 'sw.js');

function createSwHarness(options?: {
  failDeleteFor?: Set<string>;
  throwKeys?: boolean;
}) {
  const listeners = new Map<string, (event: unknown) => void>();
  const store = new Map<string, Map<string, Response>>();
  let skipWaitingCalled = false;
  let clientsClaimCalled = false;
  let putAttempts = 0;

  const toKey = (req: string | { url: string }) => (typeof req === 'string' ? req : req.url);

  const getBucket = (name: string) => {
    let bucket = store.get(name);
    if (!bucket) {
      bucket = new Map<string, Response>();
      store.set(name, bucket);
    }
    return bucket;
  };

  let fetchImpl: (req: Request) => Promise<Response> = async (req) => {
    const res = new Response(`body:${req.url}`, {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    });
    Object.defineProperty(res, 'type', { value: 'basic', configurable: true });
    return res;
  };

  const makeBasicResponse = (body: BodyInit | null, init?: ResponseInit) => {
    const res = new Response(body, init);
    Object.defineProperty(res, 'type', { value: 'basic', configurable: true });
    return res;
  };

  const cachesMock = {
    async open(name: string) {
      const bucket = getBucket(name);
      return {
        async addAll(urls: string[]) {
          for (const url of urls) {
            const res = await fetchImpl(new Request(`https://fb.netdev.be${url}`));
            bucket.set(`https://fb.netdev.be${url}`, res.clone());
          }
        },
        async keys() {
          return Array.from(bucket.keys()).map((url) => ({ url }));
        },
        async match(req: string | { url: string }) {
          const hit = bucket.get(toKey(req));
          return hit ? hit.clone() : undefined;
        },
        async put(req: string | { url: string }, res: Response) {
          putAttempts += 1;
          bucket.set(toKey(req), res.clone());
        },
        async delete(req: string | { url: string }) {
          return bucket.delete(toKey(req));
        },
      };
    },
    async keys() {
      if (options?.throwKeys) throw new Error('CacheStorage keys failed');
      return Array.from(store.keys());
    },
    async delete(name: string) {
      if (options?.failDeleteFor?.has(name)) {
        throw new Error(`Delete blocked for ${name}`);
      }
      return store.delete(name);
    },
  };

  const sandbox = {
    self: {
      location: { origin: 'https://fb.netdev.be' },
      addEventListener(type: string, handler: (event: unknown) => void) {
        listeners.set(type, handler);
      },
      skipWaiting() {
        skipWaitingCalled = true;
        return Promise.resolve();
      },
      clients: {
        claim() {
          clientsClaimCalled = true;
          return Promise.resolve();
        },
      },
    },
    caches: cachesMock,
    fetch: (req: Request) => fetchImpl(req),
    Headers,
    Response,
    URL,
    Date,
    Number,
  };

  const swCode = fs.readFileSync(SW_PATH, 'utf8');
  vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });

  return {
    store,
    cachesMock,
    makeBasicResponse,
    setFetchImpl(fn: (req: Request) => Promise<Response>) {
      fetchImpl = fn;
    },
    get skipWaitingCalled() {
      return skipWaitingCalled;
    },
    get clientsClaimCalled() {
      return clientsClaimCalled;
    },
    get putAttempts() {
      return putAttempts;
    },
    resetPutAttempts() {
      putAttempts = 0;
    },
    async dispatchInstall() {
      const handler = listeners.get('install');
      assert.ok(handler, 'sw.js must register install listener');
      const waits: Promise<unknown>[] = [];
      handler({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
      await Promise.all(waits);
    },
    async dispatchActivate() {
      const handler = listeners.get('activate');
      assert.ok(handler, 'sw.js must register activate listener');
      const waits: Promise<unknown>[] = [];
      handler({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
      await Promise.all(waits);
    },
    async dispatchFetch(url: string, method = 'GET') {
      const handler = listeners.get('fetch');
      assert.ok(handler, 'sw.js must register fetch listener');
      let respondedWith: Promise<Response> | null = null;
      const waits: Promise<unknown>[] = [];
      handler({
        request: new Request(url, { method }),
        respondWith: (p: Promise<Response>) => {
          respondedWith = p;
        },
        waitUntil: (p: Promise<unknown>) => waits.push(p),
      });
      const response = respondedWith ? await respondedWith : null;
      await Promise.all(waits);
      return response;
    },
  };
}

describe('Station search normalization & FR/NL/EN fuzzy matching', () => {
  it('normalizeSearchText strips diacritics, zero-width chars, punctuation, and expands ligatures', () => {
    assert.equal(normalizeSearchText('Chaussée de Vilvorde'), 'chaussee de vilvorde');
    assert.equal(normalizeSearchText('Zoniënwoud — Ceinture Sud'), 'zonienwoud ceinture sud');
    assert.equal(normalizeSearchText('\ufeff\u200bQuartier\u00a0Européen!'), 'quartier europeen');
    assert.equal(normalizeSearchText('Cœur d’Ixelles / Straße'), 'coeur d ixelles strasse');
    assert.equal(normalizeSearchText('   ---   '), '');
    assert.equal(normalizeSearchText(null), '');
    assert.equal(normalizeSearchText(undefined), '');
  });

  it('treats empty, whitespace, punctuation-only, zero-width, and non-string queries as unfiltered', () => {
    for (const emptyQuery of ['', '   ', '---', '/.,!', '\u200b\ufeff', null as unknown as string]) {
      const result = filterStations(STATIONS, {
        corridor: 'all',
        commune: 'all',
        query: emptyQuery,
      });
      assert.equal(result.length, STATIONS.length, `Failed for query ${JSON.stringify(emptyQuery)}`);

      const scoped = filterStations(STATIONS, {
        corridor: 'eu-quarter',
        commune: 'all',
        query: emptyQuery,
      });
      assert.ok(scoped.length > 0 && scoped.every((s) => s.corridor === 'eu-quarter'));
    }
  });

  it('matches accented FR/NL/EN street, commune, and corridor names regardless of diacritics', () => {
    const cases: Array<{ query: string; expectedIds: string[] }> = [
      // Accent-insensitive street searches
      { query: 'chaussee', expectedIds: ['CB02411'] },
      { query: 'poincare', expectedIds: ['CB2105'] },
      { query: 'leopold', expectedIds: ['CEV011'] },
      { query: 'general', expectedIds: ['CEE016', 'CEK049'] },
      // French localized commune & corridor names
      { query: 'Bruxelles-Ville', expectedIds: ['CB1101', 'CB1142', 'CB1143'] },
      { query: 'quartier europeen', expectedIds: ['CB1142', 'CB1143', 'CEK31'] },
      { query: 'foret de soignes', expectedIds: ['CB1699', 'COM205', 'CVT387'] },
      { query: 'petite ceinture', expectedIds: ['CB1101', 'CB2105', 'CJE181'] },
      { query: 'axe du canal', expectedIds: ['CAT17', 'CB02411', 'CJM90'] },
      // Dutch localized commune & corridor names
      { query: 'Brussel-Stad', expectedIds: ['CB1101', 'CB1142', 'CB1143'] },
      { query: 'Elsene', expectedIds: ['CB1599', 'CB1699', 'CEE016', 'CEK049'] },
      { query: 'Oudergem', expectedIds: ['COM205'] },
      { query: 'Vorst', expectedIds: ['CVT387'] },
      { query: 'Laken', expectedIds: ['CB02411'] },
      { query: 'Sint-Jans-Molenbeek', expectedIds: ['CJM90'] },
      { query: 'Sint-Lambrechts-Woluwe', expectedIds: ['CEK18', 'CEV011', 'CLW239'] },
      { query: 'Europese Wijk', expectedIds: ['CB1142', 'CB1143', 'CEK31'] },
      { query: 'zonienwoud', expectedIds: ['CB1699', 'COM205', 'CVT387'] },
      { query: 'Vijfhoek', expectedIds: ['CB1101', 'CB2105', 'CJE181'] },
      { query: 'Kleine Ring', expectedIds: ['CB1101', 'CB2105', 'CJE181'] },
      { query: 'Kanaal-as', expectedIds: ['CAT17', 'CB02411', 'CJM90'] },
      // Apostrophe-collapsed and multi-token AND matching
      { query: 'lexposition', expectedIds: ['CJE181'] },
      { query: "l'exposition", expectedIds: ['CJE181'] },
      { query: 'bois cambre', expectedIds: ['CB1699'] },
      { query: '1050 ulb', expectedIds: ['CB1599', 'CEE016', 'CEK049'] },
      { query: '1050 campus', expectedIds: ['CB1599'] },
    ];

    for (const { query, expectedIds } of cases) {
      const actual = filterStations(STATIONS, { corridor: 'all', commune: 'all', query })
        .map((s) => s.id)
        .sort();
      assert.deepEqual(
        actual,
        expectedIds.slice().sort(),
        `Unexpected station matches for query ${JSON.stringify(query)}`,
      );
    }
  });

  it('supports typo-tolerant fuzzy matching on names while keeping IDs/numbers strict', () => {
    // Minor spelling variations & adjacent transpositions (e.g. NL "Tervuren" vs FR "Tervueren")
    const fuzzyCases: Array<{ query: string; mustInclude: string }> = [
      { query: 'tervuren', mustInclude: 'CEK18' },
      { query: 'anderleht', mustInclude: 'CB2105' },
      { query: 'schuamn', mustInclude: 'CB1143' },
      { query: 'elsne', mustInclude: 'CB1599' },
      { query: 'oudregem', mustInclude: 'COM205' },
      { query: 'bruxlles', mustInclude: 'CB1101' },
      { query: 'woluve', mustInclude: 'CLW239' },
    ];
    for (const { query, mustInclude } of fuzzyCases) {
      const hits = filterStations(STATIONS, { corridor: 'all', commune: 'all', query }).map((s) => s.id);
      assert.ok(hits.includes(mustInclude), `Expected fuzzy query ${JSON.stringify(query)} to match ${mustInclude}, got ${hits.join(',')}`);
    }

    // Numeric / ID tokens must NOT fuzzy-match nearby station IDs or postal codes
    for (const strictMiss of ['CB1199', '1099', '9999', 'nonexistent-station-xyz-999', 'zzzz']) {
      const hits = filterStations(STATIONS, { corridor: 'all', commune: 'all', query: strictMiss });
      assert.deepEqual(hits, [], `Expected strict no-match for ${JSON.stringify(strictMiss)}`);
    }
  });
});

describe('CSV & JSON export hardening edge cases', () => {
  it('neutralizes invisible-prefixed control triggers (tab/CR/LF) in both client and server exporters', () => {
    const invisibleControlPayloads = [
      '\u200b\tpayload',
      '\ufeff\rpayload',
      '\u00a0\npayload',
      ' \t=1+1',
      '\u2060\tcmd|calc',
    ];
    for (const payload of invisibleControlPayloads) {
      assert.ok(
        neutralizeCsvFormula(payload).startsWith("'"),
        `neutralizeCsvFormula must neutralize ${JSON.stringify(payload)}`,
      );
      const clientEscaped = escapeCsvField(payload);
      const clientUnquoted = clientEscaped.startsWith('"')
        ? clientEscaped.slice(1, -1).replace(/""/g, '"')
        : clientEscaped;
      assert.ok(clientUnquoted.startsWith("'"), `escapeCsvField must neutralize ${JSON.stringify(payload)}`);

      const serverEscaped = sanitizeCsvCell(payload);
      assert.ok(serverEscaped.startsWith(`"'`), `sanitizeCsvCell must neutralize ${JSON.stringify(payload)}`);
    }

    // Benign leading spaces or embedded newlines without formula triggers remain unprefixed.
    assert.equal(neutralizeCsvFormula('  Brussels'), '  Brussels');
    assert.equal(sanitizeCsvCell('  Brussels'), '  Brussels');
    assert.equal(sanitizeCsvCell('line1\nline2'), '"line1\nline2"');
  });

  it('normalizes non-finite numbers consistently across sanitizeCsvCell and escapeCsvField', () => {
    for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.equal(escapeCsvField(badNum), '');
      assert.equal(sanitizeCsvCell(badNum), '');
    }
  });

  it('preserves UTF-8 FR/NL accents and handles empty/non-finite rows in CSV & JSON exports', () => {
    const accentedStation = {
      ...STATIONS[0],
      shortLabel: 'CB1101 — Chaussée Européenne / Zoniënwoud',
      commune: 'Bruxelles-Ville',
    };
    const stationCsv = buildStationHistoryCsv(accentedStation, [
      { date: '09-01', fullDate: '2026-09-01', count: Number.POSITIVE_INFINITY },
      { date: '09-02', fullDate: '2026-09-02', count: 1420 },
    ]);
    assert.ok(stationCsv.includes('Chaussée Européenne / Zoniënwoud'));
    assert.doesNotMatch(stationCsv, /Infinity|NaN/);
    assert.ok(stationCsv.endsWith('\r\n'));

    const historicalCsv = buildHistoricalSeriesCsv(
      [
        { month: 'Février', '2019': 100, '2020': Number.POSITIVE_INFINITY, '2021': null },
        null as unknown as Record<string, unknown>,
      ],
      [{ year: '2019', total: -50 }, { year: '2020', total: Number.NaN }],
    );
    assert.ok(historicalCsv.includes('Février,100,,'));
    assert.doesNotMatch(historicalCsv, /Infinity|NaN/);
    assert.ok(historicalCsv.endsWith('Annual Total,0,0,0,0,0,0,0,0\r\n'));

    const report = computeCorridorIntelligence({
      CB1142: { day_cnt: Number.NaN, hour_cnt: -10, cnt_time: '2026-09-01T08:00:00Z' },
    });
    const reportCsv = formatCorridorReportAsCsv(report);
    assert.doesNotMatch(reportCsv, /Infinity|NaN/);
    assert.equal(formatCorridorsSummaryAsCsv([]).trimEnd().split('\r\n').length, 1);

    const parsedCompact = JSON.parse(formatCorridorReportAsJson(report));
    const parsedPretty = JSON.parse(formatCorridorReportAsJson(report, { pretty: true }));
    assert.deepEqual(parsedCompact, parsedPretty);
    assert.equal(parsedCompact.schema, 'fb.netdev.be/corridor-intelligence/v1');
    assert.equal(parsedCompact.data.networkTotals.activeStations, 0);
  });

  it('tolerates null/sparse rows, quotes, CRLF/LF newlines, and Unicode FR/NL/EN text in CSV/JSON exports', () => {
    const sparseStationCsv = buildStationHistoryCsv(
      {
        ...STATIONS[0],
        shortLabel: 'CB1101 — "Rue de la Loi", Chaussée\r\nd\'Ixelles / Zoniënwoud',
      },
      [
        null as unknown as { date: string; fullDate: string; count: number },
        { date: '09-03', fullDate: '2026-09-03', count: 55 },
      ],
    );
    assert.ok(sparseStationCsv.includes('""Rue de la Loi""'));
    assert.ok(sparseStationCsv.includes('Zoniënwoud'));
    assert.ok(sparseStationCsv.includes(',55\r\n'));

    const nullHistoryCsv = buildHistoricalSeriesCsv(
      null as unknown as ReadonlyArray<Record<string, unknown>>,
    );
    assert.equal(
      nullHistoryCsv,
      'month,2019,2020,2021,2022,2023,2024,2025,2026\r\nAnnual Total,0,0,0,0,0,0,0,0\r\n',
    );

    const sparseReportCsv = formatCorridorReportAsCsv({
      stations: [null as unknown as never],
    } as unknown as ReturnType<typeof computeCorridorIntelligence>);
    assert.equal(sparseReportCsv.trimEnd().split('\r\n').length, 1);

    const sparseSummaryCsv = formatCorridorsSummaryAsCsv([
      null as unknown as never,
      {
        corridor: 'eu-quarter',
        name: 'Quartier Européen, "Schuman"\nAxis',
        stationCount: 1,
        activeStationCount: 1,
        totalDayCount: 100,
        totalHourCount: 10,
        baselineDayCount: 80,
        deltaPct: 25,
        status: 'surge',
        avgSpeedKmh: 19,
        ecoImpact: null,
        topStation: null,
      } as unknown as never,
    ]);
    assert.ok(sparseSummaryCsv.includes('"Quartier Européen, ""Schuman""\nAxis"'));
    assert.doesNotMatch(sparseSummaryCsv, /NaN|Infinity/);

    const nullJson = JSON.parse(
      formatCorridorReportAsJson(null as unknown as ReturnType<typeof computeCorridorIntelligence>),
    );
    assert.equal(nullJson.schema, 'fb.netdev.be/corridor-intelligence/v1');
    assert.equal(nullJson.data, null);
    assert.equal(typeof nullJson.generatedAt, 'string');
  });
});

describe('Service Worker cache invalidation & versioning edge cases', () => {
  it('prunes legacy caches, sweeps expired/unstamped API entries, and survives deletion errors on activate', async () => {
    const sw = createSwHarness({ failDeleteFor: new Set(['fb-bxl-static-v1']) });
    sw.store.set('fb-bxl-static-v1', new Map());
    sw.store.set('fb-bxl-static-v2', new Map());
    sw.store.set('fb-bxl-api-v3', new Map());
    sw.store.set('legacy-unprefixed-cache', new Map());
    sw.store.set('fb-bxl-static-v4', new Map());

    const apiCache = new Map<string, Response>([
      [
        'https://fb.netdev.be/api/fresh',
        new Response('{"fresh":true}', {
          status: 200,
          headers: { 'x-sw-cached-at': String(Date.now()) },
        }),
      ],
      [
        'https://fb.netdev.be/api/expired',
        new Response('{"fresh":false}', {
          status: 200,
          headers: { 'x-sw-cached-at': String(Date.now() - 2 * 60 * 60 * 1000) },
        }),
      ],
      [
        'https://fb.netdev.be/api/unstamped',
        new Response('{"legacy":true}', { status: 200 }),
      ],
      [
        'https://fb.netdev.be/api/corrupt',
        new Response('{"bad":true}', {
          status: 200,
          headers: { 'x-sw-cached-at': '   ' },
        }),
      ],
    ]);
    sw.store.set('fb-bxl-api-v4', apiCache);

    await sw.dispatchActivate();
    assert.equal(sw.clientsClaimCalled, true, 'clients.claim() must run even if one delete fails');
    assert.equal(sw.store.has('fb-bxl-static-v2'), false);
    assert.equal(sw.store.has('fb-bxl-api-v3'), false);
    assert.equal(sw.store.has('legacy-unprefixed-cache'), false);
    assert.equal(sw.store.has('fb-bxl-static-v4'), true);
    assert.equal(sw.store.has('fb-bxl-api-v4'), true);
    assert.equal(apiCache.has('https://fb.netdev.be/api/fresh'), true);
    assert.equal(apiCache.has('https://fb.netdev.be/api/expired'), false);
    assert.equal(apiCache.has('https://fb.netdev.be/api/unstamped'), false);
    assert.equal(apiCache.has('https://fb.netdev.be/api/corrupt'), false);
  });

  it('survives caches.keys() rejection during activate and still claims clients', async () => {
    const sw = createSwHarness({ throwKeys: true });
    await sw.dispatchActivate();
    assert.equal(sw.clientsClaimCalled, true);
  });

  it('fails closed and evicts unstamped/expired API entries on offline fallback', async () => {
    const sw = createSwHarness();
    const apiCache = new Map<string, Response>([
      ['https://fb.netdev.be/api/no-stamp', new Response('{"old":1}', { status: 200 })],
      [
        'https://fb.netdev.be/api/stale',
        new Response('{"old":2}', {
          status: 200,
          headers: { 'x-sw-cached-at': String(Date.now() - 90 * 60 * 1000) },
        }),
      ],
    ]);
    sw.store.set('fb-bxl-api-v4', apiCache);
    sw.setFetchImpl(async () => {
      throw new TypeError('Offline');
    });

    const noStampRes = await sw.dispatchFetch('https://fb.netdev.be/api/no-stamp');
    assert.equal(noStampRes?.status, 503);
    assert.equal(apiCache.has('https://fb.netdev.be/api/no-stamp'), false);

    const staleRes = await sw.dispatchFetch('https://fb.netdev.be/api/stale');
    assert.equal(staleRes?.status, 503);
    assert.equal(apiCache.has('https://fb.netdev.be/api/stale'), false);
  });

  it('invalidates previously cached API and SWR static entries when upstream sends Cache-Control: no-store', async () => {
    const sw = createSwHarness();

    // Seed both API and unhashed static caches
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ v: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await sw.dispatchFetch('https://fb.netdev.be/api/corridors');
    await sw.dispatchFetch('https://fb.netdev.be/images/counters/CB1101.webp');
    assert.equal(sw.store.get('fb-bxl-api-v4')?.has('https://fb.netdev.be/api/corridors'), true);
    assert.equal(
      sw.store.get('fb-bxl-static-v4')?.has('https://fb.netdev.be/images/counters/CB1101.webp'),
      true,
    );

    // Server flips both to no-store -> prior cached entries must be evicted
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ v: 2 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      }),
    );
    await sw.dispatchFetch('https://fb.netdev.be/api/corridors');
    await sw.dispatchFetch('https://fb.netdev.be/images/counters/CB1101.webp');
    assert.equal(sw.store.get('fb-bxl-api-v4')?.has('https://fb.netdev.be/api/corridors'), false);
    assert.equal(
      sw.store.get('fb-bxl-static-v4')?.has('https://fb.netdev.be/images/counters/CB1101.webp'),
      false,
    );
  });

  it('skips caching 206 Partial Content responses across API, immutable, and SWR handlers', async () => {
    const sw = createSwHarness();
    sw.resetPutAttempts();
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse('partial', {
        status: 206,
        headers: { 'Content-Range': 'bytes 0-6/100' },
      }),
    );

    assert.equal((await sw.dispatchFetch('https://fb.netdev.be/api/partial'))?.status, 206);
    assert.equal((await sw.dispatchFetch('https://fb.netdev.be/assets/chunk-abc.js'))?.status, 206);
    assert.equal((await sw.dispatchFetch('https://fb.netdev.be/images/counters/CB1101.webp'))?.status, 206);
    assert.equal(sw.putAttempts, 0, '206 Partial Content responses must never be passed to cache.put()');
  });
});
