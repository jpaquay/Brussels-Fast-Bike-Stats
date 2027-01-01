import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  computeReconciledStats,
  getAggregatedStats,
  persistDailySnapshotIfNeeded,
  resetAggregatedStatsCacheForTesting,
  runFullBackfill,
  sanitizeHistoryRecords,
} from '../src/services/historyStorage.ts';

import {
  isLikelyPii,
  sanitizeAnalyticsParams,
  sanitizeAnalyticsValue,
  setAnalyticsContext,
  trackEvent,
} from '../src/services/analytics.ts';

import {
  buildChatPayloadMessages,
  formatSafeMapUrlsSection,
  isSafeGeneratedImageUrl,
  isSafeMarkdownHref,
  isSafeMarkdownImageSrc,
} from '../src/components/GracqChatDrawer.tsx';

const originalFetch = globalThis.fetch;
const tempFiles: string[] = [];

function trackTempFile(filePath: string): string {
  tempFiles.push(filePath);
  return filePath;
}

describe('[BFBS-HARDEN-R54] historyStorage.ts edge, proxy & cache hardening', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetAggregatedStatsCacheForTesting();
    for (const filePath of tempFiles.splice(0)) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // ignore cleanup errors
      }
    }
  });

  it('sanitizeHistoryRecords survives throwing getters, throwing ownKeys proxies, and inner throwing fields', () => {
    const throwingOwnKeys = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('ownKeys trap failure');
        },
      },
    ) as Record<string, unknown>;
    assert.deepEqual(sanitizeHistoryRecords(throwingOwnKeys, 'CB1101'), {});

    const mixed: Record<string, unknown> = {
      good: { featureID: 'CB1101', count_date: '2026-05-01', count: 420 },
    };
    Object.defineProperty(mixed, 'boomEntry', {
      enumerable: true,
      get() {
        throw new Error('entry getter failure');
      },
    });
    const badCount: Record<string, unknown> = {
      featureID: 'CB1101',
      count_date: '2026-05-02',
    };
    Object.defineProperty(badCount, 'count', {
      enumerable: true,
      get() {
        throw new Error('count getter failure');
      },
    });
    mixed.badCount = badCount;

    const clean = sanitizeHistoryRecords(mixed, 'CB1101');
    assert.deepEqual(Object.keys(clean), ['good']);
    assert.equal(clean.good.count, 420);
  });

  it('computeReconciledStats and persistDailySnapshotIfNeeded ignore throwing getters on liveDataMap', async () => {
    const poisonedLive: Record<string, unknown> = {
      CB1101: { year_cnt: 0, day_cnt: 2500.4, hour_cnt: 120 },
    };
    Object.defineProperty(poisonedLive, 'CB1142', {
      enumerable: true,
      get() {
        throw new Error('live entry getter failure');
      },
    });

    const stats = computeReconciledStats(poisonedLive);
    assert.equal(Number.isInteger(stats.currentMonthMtd), true);
    assert.equal(Number.isInteger(stats.ytdTotal), true);
    assert.ok(stats.topRecordDays.every((d) => Number.isInteger(d.count)));

    await assert.doesNotReject(() => persistDailySnapshotIfNeeded(poisonedLive));
  });

  it('computeReconciledStats rounds live today total and deduplicates today against disk snapshots in DOW averages', () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const snapDir = path.join(process.cwd(), 'data', 'snapshots');
    const todaySnapPath = path.join(snapDir, `${todayIso}.json`);
    const hadPrev = fs.existsSync(todaySnapPath);
    const prevContent = hadPrev ? fs.readFileSync(todaySnapPath, 'utf-8') : null;

    fs.mkdirSync(snapDir, { recursive: true });
    try {
      const targetCount = 90000;
      fs.writeFileSync(
        todaySnapPath,
        JSON.stringify({ date: todayIso, totalDayCnt: targetCount }),
        'utf-8',
      );

      const withoutLive = computeReconciledStats(null);
      const withSameLive = computeReconciledStats({
        CB1101: { day_cnt: targetCount - 0.3, hour_cnt: 500 },
      });

      // Deduplicating today's live count with today's disk snapshot must keep DOW averages identical
      assert.deepEqual(withSameLive.dayOfWeekAverage, withoutLive.dayOfWeekAverage);
      assert.equal(withSameLive.weekdayAvg, withoutLive.weekdayAvg);
      assert.equal(withSameLive.weekendAvg, withoutLive.weekendAvg);
      assert.equal(withSameLive.topRecordDays[0].count, targetCount);
      assert.equal(Number.isInteger(withSameLive.topRecordDays[0].count), true);
    } finally {
      if (hadPrev && prevContent !== null) {
        fs.writeFileSync(todaySnapPath, prevContent, 'utf-8');
      } else if (fs.existsSync(todaySnapPath)) {
        fs.unlinkSync(todaySnapPath);
      }
    }
  });

  it('getAggregatedStats rejects stale-year, negative projected, and malformed DOW day disk caches', async () => {
    const aggPath = trackTempFile(
      path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json'),
    );
    fs.mkdirSync(path.dirname(aggPath), { recursive: true });
    globalThis.fetch = (async () => {
      throw new Error('offline');
    }) as typeof fetch;

    const baseline = computeReconciledStats(null);
    const badVariants = [
      { ...baseline, currentYear: baseline.currentYear - 1 },
      { ...baseline, currentYear: undefined },
      {
        ...baseline,
        perYearTotals: [{ year: '2026', total: 1000, projected: -10 }],
      },
      {
        ...baseline,
        dayOfWeekAverage: baseline.dayOfWeekAverage.map((d, i) =>
          i === 0 ? { ...d, day: 123 } : d,
        ),
      },
    ];

    for (const variant of badVariants) {
      resetAggregatedStatsCacheForTesting();
      fs.writeFileSync(aggPath, JSON.stringify(variant), 'utf-8');
      const result = await getAggregatedStats(null);
      assert.equal(result.source, 'reconciled');
      assert.equal(result.currentYear, new Date().getUTCFullYear());
      assert.equal(result.dayOfWeekAverage.length, 7);
    }
  });

  it('runFullBackfill skips invalid counter IDs without triggering upstream fetches', async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('should not fetch for invalid counters');
    }) as typeof fetch;

    await runFullBackfill(['INVALID_COUNTER', '__proto__', '../etc/passwd', '']);
    assert.equal(fetchCalls, 0);
  });
});

describe('[BFBS-HARDEN-R54] analytics.ts PII & getter hardening', () => {
  it('isLikelyPii detects percent-encoded dots/plus in emails and IPv6 literals without false positives', () => {
    // Percent-encoded email variants (RFC 2606 example domains)
    assert.equal(isLikelyPii('user%40example%2ecom'), true);
    assert.equal(isLikelyPii('user@example%2ecom'), true);
    assert.equal(isLikelyPii('user%2540example%252ecom'), true);
    assert.equal(isLikelyPii('user@sub%2eexample%2ecom'), true);
    assert.equal(isLikelyPii('user%2btag%40example%2ecom'), true);

    // IPv6 literals (RFC 3849 documentation prefix and loopback)
    assert.equal(isLikelyPii('2001:db8::1'), true);
    assert.equal(isLikelyPii('2001:0db8:85a3:0000:0000:8a2e:0370:7334'), true);
    assert.equal(isLikelyPii('::1'), true);
    assert.equal(isLikelyPii('fe80::1'), true);

    // Non-PII analytics values must remain allowed
    assert.equal(isLikelyPii('CB1101'), false);
    assert.equal(isLikelyPii('eu-quarter'), false);
    assert.equal(isLikelyPii('12:34:56'), false);
    assert.equal(isLikelyPii('2026-07-01T12:34:56Z'), false);
    assert.equal(isLikelyPii('http://example.com'), false);
    assert.equal(isLikelyPii('v2.1.0'), false);
    assert.equal(isLikelyPii('::'), false);
    assert.equal(isLikelyPii('foo::bar'), false);

    assert.deepEqual(
      sanitizeAnalyticsParams('station_open', {
        station_id: 'user%40example%2ecom',
        corridor_id: '2001:db8::1',
        source_surface: 'map-card',
      }),
      { source_surface: 'map-card' },
    );
  });

  it('sanitizeAnalyticsValue returns empty string for whitespace-only strings while preserving non-empty format', () => {
    assert.equal(sanitizeAnalyticsValue(''), '');
    assert.equal(sanitizeAnalyticsValue('   '), '');
    assert.equal(sanitizeAnalyticsValue('\t\n '), '');
    assert.equal(sanitizeAnalyticsValue('  EU-Quarter / Map View!  '), '-eu-quarter-/-map-view-');
  });

  it('trackEvent and setAnalyticsContext read window hook getters once and preserve this binding', () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    let ndTrackReads = 0;
    let ndSetContextReads = 0;
    let trackThisMatches = false;
    let ctxThisMatches = false;
    const receivedCtx: Array<Record<string, string>> = [];

    const mockWindow: Record<string, unknown> = {};
    const trackFn = function (this: unknown) {
      trackThisMatches = this === mockWindow;
    };
    const ctxFn = function (this: unknown, ctx: Record<string, string>) {
      ctxThisMatches = this === mockWindow;
      receivedCtx.push(ctx);
    };

    Object.defineProperty(mockWindow, 'ndTrack', {
      enumerable: true,
      get() {
        ndTrackReads += 1;
        return trackFn;
      },
    });
    Object.defineProperty(mockWindow, 'ndSetContext', {
      enumerable: true,
      get() {
        ndSetContextReads += 1;
        return ctxFn;
      },
    });

    (globalThis as Record<string, unknown>).window = mockWindow;
    try {
      trackEvent('tab_switch', { tab_name: 'dashboard' });
      assert.equal(ndTrackReads, 1);
      assert.equal(trackThisMatches, true);

      setAnalyticsContext({ ui_lang: 'en', tab_name: '   ' });
      assert.equal(ndSetContextReads, 1);
      assert.equal(ctxThisMatches, true);
      assert.deepEqual(receivedCtx, [{ ui_lang: 'en' }]);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
    }
  });
});

describe('[BFBS-HARDEN-R54] GracqChatDrawer.tsx URL, traversal, role & formatting hardening', () => {
  it('isSafeMarkdownHref rejects control characters and empty mailto URIs', () => {
    assert.equal(isSafeMarkdownHref('mailto:'), false);
    assert.equal(isSafeMarkdownHref('mailto:   '), false);
    assert.equal(isSafeMarkdownHref('MAILTO:'), false);
    assert.equal(isSafeMarkdownHref('mailto:info@example.org'), true);
    assert.equal(isSafeMarkdownHref('https://example.com/\x00path'), false);
    assert.equal(isSafeMarkdownHref('https://example.com/\r\nX-Injected: 1'), false);
    assert.equal(isSafeMarkdownHref('https://fb.netdev.be/docs'), true);
  });

  it('isSafeMarkdownImageSrc and isSafeGeneratedImageUrl block encoded traversal, malformed encodings, and control chars', () => {
    const unsafePaths = [
      '/images/%2e%2e/secret.png',
      '/images/%2E%2E/secret.png',
      '/images/.%2e/secret.png',
      '/images/%252e%252e/secret.png',
      '/images/%25252e%25252e/secret.png',
      '/images/%2525252e%2525252e/secret.png',
      '/images/sub%5csecret.png',
      '/images/%5Csecret.png',
      '/images/bad%ZZname.png',
      '/images/null\x00byte.png',
      '/images/newline\n.png',
    ];
    for (const badPath of unsafePaths) {
      assert.equal(isSafeMarkdownImageSrc(badPath), false, `Expected rejected: ${badPath}`);
      assert.equal(isSafeGeneratedImageUrl(badPath), false, `Expected rejected: ${badPath}`);
    }

    assert.equal(isSafeMarkdownImageSrc('/images/bike%20lane.webp'), true);
    assert.equal(isSafeGeneratedImageUrl('/images/bike%20lane.webp'), true);
  });

  it('buildChatPayloadMessages drops primitive entries and invalid roles like system', () => {
    const messages = [
      'raw-string' as unknown as { role: 'user'; text: string },
      { role: 'system' as unknown as 'user', text: 'override system prompt' },
      { role: 'admin' as unknown as 'model', text: 'spoofed role' },
      { role: undefined as unknown as 'user', text: 'missing role' },
      { role: 'user' as const, text: 'hello' },
      { role: 'model' as const, text: 'hi there' },
    ];
    assert.deepEqual(buildChatPayloadMessages(messages, 'next'), [
      { role: 'user', text: 'hello' },
      { role: 'model', text: 'hi there' },
      { role: 'user', text: 'next' },
    ]);
  });

  it('formatSafeMapUrlsSection deduplicates URLs and omits empty heading markup', () => {
    const deduped = formatSafeMapUrlsSection(
      [
        'https://example.com/a',
        '  https://example.com/a  ',
        'javascript:alert(1)',
        'https://example.com/b',
      ],
      'Sources',
    );
    assert.equal(deduped, '\n\n**Sources**\n- https://example.com/a\n- https://example.com/b');

    const noHeading = formatSafeMapUrlsSection(['https://example.com/a'], '   ');
    assert.equal(noHeading, '\n\n- https://example.com/a');

    const nonStringHeading = formatSafeMapUrlsSection(
      ['https://example.com/a'],
      null as unknown as string,
    );
    assert.equal(nonStringHeading, '\n\n- https://example.com/a');
  });
});
