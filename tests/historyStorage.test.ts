import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { STATIONS, VALID_COUNTERS as CANONICAL_VALID_COUNTERS } from '../src/data/stations';
import {
  VALID_COUNTERS,
  computeReconciledStats,
  getAggregatedStats,
  getHistoricalCounts,
  isBackfillRunning,
  persistDailySnapshotIfNeeded,
  resetAggregatedStatsCacheForTesting,
  runFullBackfill,
  sanitizeDateRange
} from '../src/services/historyStorage';

const originalFetch = globalThis.fetch;
const tempCacheFiles: string[] = [];

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetAggregatedStatsCacheForTesting();
  for (const filePath of tempCacheFiles.splice(0)) {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }
});

describe('historyStorage canonical registry & date sanitization', () => {
  it('consumes canonical VALID_COUNTERS directly from src/data/stations.ts', () => {
    assert.equal(VALID_COUNTERS, CANONICAL_VALID_COUNTERS);
    assert.equal(VALID_COUNTERS.size, STATIONS.length);
    for (const station of STATIONS) {
      assert.equal(VALID_COUNTERS.has(station.id), true);
    }
  });

  it('clamps invalid, reversed, and oversized date ranges to protect storage', () => {
    const reversed = sanitizeDateRange('20250615', '20250601');
    assert.ok(reversed.startDate <= reversed.endDate);

    const oversized = sanitizeDateRange('20200101', '20250601');
    const startMs = Date.UTC(
      parseInt(oversized.startDate.slice(0, 4), 10),
      parseInt(oversized.startDate.slice(4, 6), 10) - 1,
      parseInt(oversized.startDate.slice(6, 8), 10)
    );
    const endMs = Date.UTC(
      parseInt(oversized.endDate.slice(0, 4), 10),
      parseInt(oversized.endDate.slice(4, 6), 10) - 1,
      parseInt(oversized.endDate.slice(6, 8), 10)
    );
    const diffDays = Math.ceil((endMs - startMs) / 86400000);
    assert.ok(diffDays <= 370, `Expected <= 370 days, got ${diffDays}`);

    const valid = sanitizeDateRange('20250501', '20250510');
    assert.deepEqual(valid, { startDate: '20250501', endDate: '20250510' });

    // Malformed, non-existent calendar dates, pre-2018, and far-future values fall back safely
    const defaults = sanitizeDateRange(undefined, undefined);
    assert.match(defaults.startDate, /^\d{8}$/);
    assert.match(defaults.endDate, /^\d{8}$/);
    assert.ok(defaults.startDate < defaults.endDate);

    const feb30 = sanitizeDateRange('20250230', '20251301');
    assert.equal(feb30.endDate, defaults.endDate);
    assert.equal(feb30.startDate, defaults.startDate);

    const hyphenated = sanitizeDateRange('2025-05-01', '2025-05-10');
    assert.equal(hyphenated.endDate, defaults.endDate);

    const pre2018 = sanitizeDateRange('20171231', '20180115');
    assert.equal(pre2018.endDate, '20180115');
    assert.equal(pre2018.startDate, '20171216');

    const farFuture = sanitizeDateRange('20990101', '20991231');
    assert.equal(farFuture.endDate, defaults.endDate);
  });
});

describe('historyStorage strict SUM(Jan..Dec) === AnnualTotal invariant', () => {
  it('preserves exact monthly-to-annual reconciliation for every year 2019..2025 and 2026 YTD', () => {
    const stats = computeReconciledStats({
      CB1142: { day_cnt: 5210, hour_cnt: 610 },
      CB1101: { day_cnt: 4890, hour_cnt: 540 }
    });

    assert.equal(stats.dottedScatterData.length, 12);
    assert.equal(stats.source, 'reconciled');
    assert.ok(Date.parse(stats.fetchedAt) > 0);
    assert.equal(stats.freshness.source, 'reconciled');
    assert.equal(stats.freshness.fetchedAt, stats.fetchedAt);

    const completedYears = ['2019', '2020', '2021', '2022', '2023', '2024', '2025'];
    for (const year of completedYears) {
      const monthlySum = stats.dottedScatterData.reduce((acc, row) => {
        const val = row[year];
        return acc + (typeof val === 'number' ? val : 0);
      }, 0);
      const annualEntry = stats.perYearTotals.find((entry) => entry.year === year);
      assert.ok(annualEntry, `Missing annual total entry for ${year}`);
      assert.equal(
        monthlySum,
        annualEntry.total,
        `Invariant violated for ${year}: SUM(Jan..Dec)=${monthlySum} !== AnnualTotal=${annualEntry.total}`
      );
    }

    // 2026 YTD reconciliation: SUM(non-null 2026 months) === perYearTotals['2026'].total === ytdTotal
    const ytd2026MonthlySum = stats.dottedScatterData.reduce((acc, row) => {
      const val = row['2026'];
      return acc + (typeof val === 'number' ? val : 0);
    }, 0);
    const annual2026 = stats.perYearTotals.find((entry) => entry.year === '2026');
    assert.ok(annual2026);
    assert.equal(ytd2026MonthlySum, stats.ytdTotal);
    assert.equal(annual2026.total, stats.ytdTotal);
    assert.equal(annual2026.projected, stats.projectedFullYear);
  });
});

describe('historyStorage freshness metadata & offline SWR behavior', () => {
  it('attaches source and fetchedAt metadata on synthetic fallback without network calls', async () => {
    // Guarantee $0 external network access
    globalThis.fetch = (async () => {
      throw new Error('Offline test: network disabled');
    }) as typeof fetch;

    const result = await getHistoricalCounts('INVALID_ID', '20240101', '20240103');
    assert.equal(result.source, 'synthetic');
    assert.ok(Date.parse(result.fetchedAt) > 0);
    assert.equal(result.meta.source, 'synthetic');
    assert.equal(result.meta.fetchedAt, result.fetchedAt);
    assert.equal(result.meta.featureID, 'CB1101'); // Fallback canonical station
    assert.equal(result.meta.recordCount, 3);
    assert.equal(Object.keys(result.data).length, 3);
  });

  it('returns live source metadata when upstream responds and reads from disk on subsequent call', async () => {
    const startDate = '20230301';
    const endDate = '20230302';
    const cacheFile = path.join(process.cwd(), 'data', 'history', `CB1142_${startDate}_${endDate}.json`);
    tempCacheFiles.push(cacheFile);
    if (fs.existsSync(cacheFile)) {
      fs.unlinkSync(cacheFile);
    }

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: {
            'CB1142_2023-03-01': { featureID: 'CB1142', count_date: '2023-03-01', count: 4321 },
            'CB1142_2023-03-02': { featureID: 'CB1142', count_date: '2023-03-02', count: 4567 }
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const liveRes = await getHistoricalCounts('CB1142', startDate, endDate);
    assert.equal(liveRes.source, 'live');
    assert.equal(liveRes.meta.source, 'live');
    assert.equal(liveRes.meta.recordCount, 2);
    assert.ok(Date.parse(liveRes.fetchedAt) > 0);

    // Wait briefly for async disk persist, then verify disk cache hit
    await new Promise((resolve) => setTimeout(resolve, 25));
    globalThis.fetch = (async () => {
      throw new Error('Should not hit network when disk cache is warm');
    }) as typeof fetch;

    const diskRes = await getHistoricalCounts('CB1142', startDate, endDate);
    assert.equal(diskRes.source, 'disk');
    assert.equal(diskRes.meta.source, 'disk');
    assert.equal(diskRes.data['CB1142_2023-03-01'].count, 4321);
  });

  it('serves aggregated stats from memory cache with freshness metadata on repeat calls', async () => {
    const aggCacheFile = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
    tempCacheFiles.push(aggCacheFile);
    if (fs.existsSync(aggCacheFile)) {
      fs.unlinkSync(aggCacheFile);
    }

    globalThis.fetch = (async () => {
      throw new Error('Offline test: network disabled');
    }) as typeof fetch;

    const first = await getAggregatedStats({ CB1142: { day_cnt: 5000, hour_cnt: 500 } });
    assert.equal(first.source, 'reconciled');
    assert.ok(Date.parse(first.fetchedAt) > 0);

    const second = await getAggregatedStats({ CB1142: { day_cnt: 5000, hour_cnt: 500 } });
    assert.equal(second.source, 'memory');
    assert.equal(second.freshness.source, 'memory');
    assert.equal(second.freshness.stale, false);
    assert.equal(second.fetchedAt, first.fetchedAt);
  });

  it('guards numeric aggregation against NaN, Infinity, negative, and numeric string values', async () => {
    const stats = computeReconciledStats({
      CB1142: { day_cnt: '5000', hour_cnt: NaN, year_cnt: Infinity },
      CB1101: { day_cnt: -100, hour_cnt: Infinity },
      CB1143: { day_cnt: 1200, hour_cnt: 150 }
    });
    assert.equal(Number.isFinite(stats.ytdTotal), true);
    assert.equal(Number.isFinite(stats.currentMonthMtd), true);
    assert.ok(stats.topRecordDays.every((d) => Number.isFinite(d.count)));

    // Empty/zero first snapshot call must not poison lastSnapshotDate for subsequent valid data
    const todaySnap = path.join(process.cwd(), 'data', 'snapshots', `${new Date().toISOString().slice(0, 10)}.json`);
    const hadPrevSnap = fs.existsSync(todaySnap);
    const prevSnapContents = hadPrevSnap ? fs.readFileSync(todaySnap, 'utf-8') : null;
    try {
      if (hadPrevSnap) fs.unlinkSync(todaySnap);
      await persistDailySnapshotIfNeeded({ CB1142: { year_cnt: 0, day_cnt: 0 } });
      assert.equal(fs.existsSync(todaySnap), false);

      await persistDailySnapshotIfNeeded({ CB1142: { year_cnt: 120000, day_cnt: 4200 } });
      assert.equal(fs.existsSync(todaySnap), true);
      const written = JSON.parse(fs.readFileSync(todaySnap, 'utf-8'));
      assert.equal(written.totalYearCnt, 120000);
      assert.equal(written.totalDayCnt, 4200);
    } finally {
      if (hadPrevSnap && prevSnapContents !== null) {
        fs.writeFileSync(todaySnap, prevSnapContents, 'utf-8');
      } else if (fs.existsSync(todaySnap)) {
        fs.unlinkSync(todaySnap);
      }
    }
  });

  it('falls back safely when local disk cache contains corrupt JSON or array data', async () => {
    const startDate = '20220401';
    const endDate = '20220402';
    const corruptFile = path.join(process.cwd(), 'data', 'history', `CB1101_${startDate}_${endDate}.json`);
    const arrayFile = path.join(process.cwd(), 'data', 'history', `CB1142_${startDate}_${endDate}.json`);
    tempCacheFiles.push(corruptFile, arrayFile);

    fs.mkdirSync(path.dirname(corruptFile), { recursive: true });
    fs.writeFileSync(corruptFile, '{corrupt json', 'utf-8');
    fs.writeFileSync(arrayFile, JSON.stringify({ data: [1, 2, 3] }), 'utf-8');

    globalThis.fetch = (async () => {
      throw new Error('Offline test');
    }) as typeof fetch;

    const fromCorrupt = await getHistoricalCounts('CB1101', startDate, endDate);
    assert.equal(fromCorrupt.source, 'synthetic');
    assert.equal(fromCorrupt.meta.recordCount, 2);

    const fromArray = await getHistoricalCounts('CB1142', startDate, endDate);
    assert.equal(fromArray.source, 'synthetic');
    assert.equal(fromArray.meta.recordCount, 2);
  });

  it('falls back to synthetic on HTTP 500, non-JSON 200, or empty data payload', async () => {
    const startDate = '20210701';
    const endDate = '20210702';

    globalThis.fetch = (async () =>
      new Response('Server Error', { status: 500 })) as typeof fetch;
    const errRes = await getHistoricalCounts('CB1101', startDate, endDate);
    assert.equal(errRes.source, 'synthetic');
    assert.equal(errRes.meta.recordCount, 2);

    globalThis.fetch = (async () =>
      new Response('<html><body>Maintenance</body></html>', { status: 200 })) as typeof fetch;
    const htmlRes = await getHistoricalCounts('CB1101', startDate, endDate);
    assert.equal(htmlRes.source, 'synthetic');

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })) as typeof fetch;
    const emptyRes = await getHistoricalCounts('CB1101', startDate, endDate);
    assert.equal(emptyRes.source, 'synthetic');
  });

  it('uses file mtime when disk cache omits fetchedAt and ignores empty data disk cache', async () => {
    const startDate = '20210801';
    const endDate = '20210802';
    const validFile = path.join(process.cwd(), 'data', 'history', `CB1101_${startDate}_${endDate}.json`);
    const emptyFile = path.join(process.cwd(), 'data', 'history', `CB1142_${startDate}_${endDate}.json`);
    tempCacheFiles.push(validFile, emptyFile);

    fs.mkdirSync(path.dirname(validFile), { recursive: true });
    fs.writeFileSync(
      validFile,
      JSON.stringify({
        data: { 'CB1101_2021-08-01': { featureID: 'CB1101', count_date: '2021-08-01', count: 2222 } }
      }),
      'utf-8'
    );
    fs.writeFileSync(emptyFile, JSON.stringify({ data: {} }), 'utf-8');

    globalThis.fetch = (async () => {
      throw new Error('Offline test');
    }) as typeof fetch;

    const fromDisk = await getHistoricalCounts('CB1101', startDate, endDate);
    assert.equal(fromDisk.source, 'disk');
    assert.ok(Date.parse(fromDisk.fetchedAt) > 0);
    assert.equal(fromDisk.data['CB1101_2021-08-01'].count, 2222);

    const fromEmpty = await getHistoricalCounts('CB1142', startDate, endDate);
    assert.equal(fromEmpty.source, 'synthetic');
  });

  it('loads matching aggregated stats from disk cache and ignores corrupt or stale-month disk cache', async () => {
    const aggCacheFile = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
    tempCacheFiles.push(aggCacheFile);
    fs.mkdirSync(path.dirname(aggCacheFile), { recursive: true });

    globalThis.fetch = (async () => {
      throw new Error('Offline test');
    }) as typeof fetch;

    // 1. Corrupt JSON -> falls back to freshly computed reconciled stats
    fs.writeFileSync(aggCacheFile, '{not valid json', 'utf-8');
    const afterCorrupt = await getAggregatedStats(null);
    assert.equal(afterCorrupt.source, 'reconciled');
    assert.ok(afterCorrupt.ytdTotal > 0);

    // 2. Mismatched month -> ignored and recomputed
    resetAggregatedStatsCacheForTesting();
    fs.writeFileSync(
      aggCacheFile,
      JSON.stringify({ ...afterCorrupt, currentMonthName: 'InvalidMonth' }),
      'utf-8'
    );
    const afterStaleMonth = await getAggregatedStats(null);
    assert.equal(afterStaleMonth.source, 'reconciled');

    // 3. Matching schema & month -> served as stale disk cache
    resetAggregatedStatsCacheForTesting();
    const { fetchedAt: _omit, ...withoutFetchedAt } = afterCorrupt;
    fs.writeFileSync(aggCacheFile, JSON.stringify(withoutFetchedAt), 'utf-8');
    const fromDisk = await getAggregatedStats(null);
    assert.equal(fromDisk.source, 'disk');
    assert.equal(fromDisk.freshness.stale, true);
    assert.ok(Date.parse(fromDisk.fetchedAt) > 0);
    // Allow background revalidation triggered by disk read to settle before afterEach cleanup
    await new Promise((resolve) => setTimeout(resolve, 25));
  });

  it('ignores non-object snapshot input and deduplicates daily snapshots per calendar day', async () => {
    const todaySnap = path.join(process.cwd(), 'data', 'snapshots', `${new Date().toISOString().slice(0, 10)}.json`);
    const hadPrevSnap = fs.existsSync(todaySnap);
    const prevSnapContents = hadPrevSnap ? fs.readFileSync(todaySnap, 'utf-8') : null;
    try {
      if (hadPrevSnap) fs.unlinkSync(todaySnap);
      await persistDailySnapshotIfNeeded(null as unknown as Record<string, unknown>);
      await persistDailySnapshotIfNeeded([] as unknown as Record<string, unknown>);
      assert.equal(fs.existsSync(todaySnap), false);

      await persistDailySnapshotIfNeeded({ CB1142: { year_cnt: 100000, day_cnt: 3500 } });
      assert.equal(fs.existsSync(todaySnap), true);

      // Second call on same calendar day must NOT overwrite the first snapshot (FinOps cap)
      await persistDailySnapshotIfNeeded({ CB1142: { year_cnt: 999999, day_cnt: 9999 } });
      const written = JSON.parse(fs.readFileSync(todaySnap, 'utf-8'));
      assert.equal(written.totalYearCnt, 100000);
      assert.equal(written.totalDayCnt, 3500);
    } finally {
      if (hadPrevSnap && prevSnapContents !== null) {
        fs.writeFileSync(todaySnap, prevSnapContents, 'utf-8');
      } else if (fs.existsSync(todaySnap)) {
        fs.unlinkSync(todaySnap);
      }
    }
  });

  it('blends valid high-volume disk snapshots into topRecordDays and dayOfWeekAverage while ignoring malformed ones', () => {
    const snapDir = path.join(process.cwd(), 'data', 'snapshots');
    fs.mkdirSync(snapDir, { recursive: true });
    const recordSnap = path.join(snapDir, '2026-07-07-test.json');
    const lowSnap = path.join(snapDir, '2026-07-08-test.json');
    const badSnap = path.join(snapDir, '2026-07-09-bad-test.json');
    const badDateSnap = path.join(snapDir, '2026-99-99-test.json');
    tempCacheFiles.push(recordSnap, lowSnap, badSnap, badDateSnap);

    // Tuesday 2026-07-07 record volume
    fs.writeFileSync(recordSnap, JSON.stringify({ date: '2026-07-07', totalDayCnt: 88888 }), 'utf-8');
    // Low count (< 15000) excluded from DOW average
    fs.writeFileSync(lowSnap, JSON.stringify({ date: '2026-07-08', totalDayCnt: 1200 }), 'utf-8');
    fs.writeFileSync(badSnap, '{broken', 'utf-8');
    fs.writeFileSync(badDateSnap, JSON.stringify({ date: '2026-99-99', totalDayCnt: 99999 }), 'utf-8');

    const stats = computeReconciledStats(undefined);
    assert.equal(stats.topRecordDays.length, 10);
    assert.equal(stats.topRecordDays[0].date, '2026-07-07');
    assert.equal(stats.topRecordDays[0].count, 88888);
    assert.ok(stats.topRecordDays.every((d) => d.date !== '2026-99-99'));
    // Tuesday baseline (45210) blended upward with 88888
    const tue = stats.dayOfWeekAverage.find((d) => d.day === 'Tue');
    assert.ok(tue && tue.count > 45210);
  });

  it('tracks runFullBackfill running state and completes cleanly on empty list', async () => {
    assert.equal(isBackfillRunning(), false);
    await runFullBackfill([]);
    assert.equal(isBackfillRunning(), false);
  });
});
