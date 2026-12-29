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
  persistDailySnapshotIfNeeded,
  resetAggregatedStatsCacheForTesting,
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
});
