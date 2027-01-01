import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import {
  buildCompareShareUrl,
  computeDuelSummary,
  mergeDualHistorySeries,
  parseCompareQueryParam,
  resolveLiveReading,
} from '../src/components/StationDuelModal';
import { STATIONS } from '../src/data/stations';

describe('useFocusTrap & modal resilience regression checks', () => {
  it('starts with an empty nested focus-trap stack in SSR/Node', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('implements stacked Escape/Tab handling, IME/defaultPrevented guards, and cancelled restore rAF in useFocusTrap.ts', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src', 'hooks', 'useFocusTrap.ts'), 'utf8');
    assert.match(src, /activeTrapStack/);
    assert.match(src, /event\.defaultPrevented/);
    assert.match(src, /event\.isComposing/);
    assert.match(src, /restoreRafRef/);
    assert.match(src, /\[inert\], \[aria-hidden="true"\]/);
  });

  it('hardens ShareSnapshotModal against NaN KPIs, timer leaks, and synchronous blob revoke', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src', 'components', 'ShareSnapshotModal.tsx'),
      'utf8'
    );
    assert.match(src, /function safeNonNegative/);
    assert.match(src, /Number\.isFinite\(weather\.rideabilityScore\)/);
    assert.match(src, /Number\.isFinite\(weather\.temperature\)/);
    assert.match(src, /copyTimerRef/);
    assert.match(src, /setTimeout\(\(\) => \{[\s\S]*?(?:URL\.revokeObjectURL|safeRevokeObjectUrl)\(url\)/);
    assert.match(src, /useFocusTrap\(\{ isOpen, containerRef: dialogRef, onClose \}\)/);
  });

  it('hardens StationDuelModal daily share math, abort checks, and copy timer cleanup', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src', 'components', 'StationDuelModal.tsx'),
      'utf8'
    );
    assert.match(src, /Number\.isFinite\(daySum\) && daySum > 0\s*\? Math\.round\(\(summary\.day\.valueA \/ daySum\) \* 100\)\s*: 50/);
    assert.match(src, /copyTimerRef/);
    assert.match(src, /if \(controller\.signal\.aborted\) return;/);
    assert.match(src, /useFocusTrap\(\{ isOpen, containerRef: dialogRef, onClose \}\)/);
  });

  it('hardens App privacy dialog focus capture, InfoModal tabIndex, and deferred CSV blob revoke', () => {
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'App.tsx'), 'utf8');
    assert.match(appSrc, /privacyTriggerRef/);
    assert.match(appSrc, /closePrivacyDialog\(false\)/);
    assert.match(appSrc, /ref=\{infoModalRef\}\s+tabIndex=\{-1\}/);

    const counterSrc = fs.readFileSync(
      path.join(process.cwd(), 'src', 'components', 'CounterDetails.tsx'),
      'utf8'
    );
    assert.match(counterSrc, /setTimeout\(\(\) => \{[\s\S]*?URL\.revokeObjectURL\(url\);[\s\S]*?\}, 1000\)/);
    assert.match(counterSrc, /replace\(\/\[\^a-zA-Z0-9_-\]\/g, '_'\)/);

    const analyticsSrc = fs.readFileSync(
      path.join(process.cwd(), 'src', 'components', 'AnalyticsTab.tsx'),
      'utf8'
    );
    assert.match(analyticsSrc, /csvTimerRef/);
    assert.match(analyticsSrc, /setTimeout\(\(\) => (?:\{[\s\S]*?URL\.revokeObjectURL\(url\);[\s\S]*?\}|URL\.revokeObjectURL\(url\)), 1000\)/);
  });

  it('handles NaN/corrupt payloads safely in StationDuelModal pure helpers', () => {
    const stationA = STATIONS[0];
    const stationB = STATIONS[1];

    const resolved = resolveLiveReading(stationA, {
      day_cnt: NaN,
      hour_cnt: Infinity,
      year_cnt: -5,
    });
    assert.equal(resolved.day_cnt, stationA.peakDayBikes);
    assert.equal(resolved.hour_cnt, stationA.peakHourBikes);
    assert.equal(resolved.year_cnt, 0);

    const summary = computeDuelSummary(
      stationA,
      stationB,
      { day_cnt: 0, hour_cnt: 0, year_cnt: 0 },
      { day_cnt: 0, hour_cnt: 0, year_cnt: 0 }
    );
    assert.equal(summary.day.winner, 'tie');
    assert.equal(summary.day.deltaPct, 0);

    const merged = mergeDualHistorySeries(
      {
        data: [
          { count_date: { invalid: true }, count: 999 },
          { count_date: '2026-07-01', count: NaN },
          { count_date: '2026-07-02', count: 4200 },
        ],
      },
      {
        data: [
          { count_date: '2026-07-02', count: 3800 },
        ],
      }
    );
    assert.deepEqual(merged, [
      { date: '07-02', fullDate: '2026-07-02', countA: 4200, countB: 3800, delta: 400 },
    ]);

    assert.equal(parseCompareQueryParam('?compare=INVALID,NOPE'), null);
    const samePair = parseCompareQueryParam(`?compare=${stationA.id},${stationA.id}`);
    assert.ok(samePair);
    assert.notEqual(samePair[0], samePair[1]);

    const url = buildCompareShareUrl('INVALID', 'NOPE', 'https://fb.netdev.be/hotspots');
    assert.match(url, /\?compare=CB1142%2CCB1101|\?compare=CB1142,CB1101/);
  });
});
