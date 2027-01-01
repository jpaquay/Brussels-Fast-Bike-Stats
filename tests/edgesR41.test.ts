import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeTranscriptChunk,
  applyTranscriptTurnChunk,
} from '../src/hooks/useLiveVoice.ts';
import { filterVisibleYears } from '../src/components/AnalyticsTab.tsx';
import {
  parseUrlFilterParams,
  parseTabFromUrl,
  sanitizeStationParam,
  parseFilterStateFromUrl,
} from '../src/App.tsx';

describe('[BFBS-HARDEN-R41] Fail-closed pure helper hardening and edge tests', () => {
  it('mergeTranscriptChunk fails closed on non-string inputs and preserves clean merging semantics', () => {
    assert.equal(mergeTranscriptChunk(null as unknown as string, null as unknown as string), '');
    assert.equal(
      mergeTranscriptChunk(undefined as unknown as string, 123 as unknown as string),
      ''
    );
    assert.equal(mergeTranscriptChunk({} as unknown as string, '  hello  '), 'hello');
    assert.equal(mergeTranscriptChunk('previous', null as unknown as string), 'previous');
    assert.equal(mergeTranscriptChunk('previous', undefined as unknown as string), 'previous');
    assert.equal(mergeTranscriptChunk('previous', 42 as unknown as string), 'previous');

    assert.equal(mergeTranscriptChunk('', '  first chunk  '), 'first chunk');
    assert.equal(mergeTranscriptChunk('first chunk', 'second chunk'), 'first chunk second chunk');
    assert.equal(mergeTranscriptChunk('first chunk\n', 'next line'), 'first chunk\nnext line');
    assert.equal(mergeTranscriptChunk('first chunk', '!'), 'first chunk!');
    assert.equal(
      mergeTranscriptChunk('first chunk', 'first chunk revised'),
      'first chunk revised'
    );
  });

  it('applyTranscriptTurnChunk handles nullish/corrupted refs, non-string chunks, and boolean normalization', () => {
    // Missing/non-object refs fail closed without throwing
    assert.equal(
      applyTranscriptTurnChunk(
        null as unknown as { current: string },
        null as unknown as { current: boolean },
        'hello',
        true
      ),
      'hello'
    );
    assert.equal(
      applyTranscriptTurnChunk(
        undefined as unknown as { current: string },
        undefined as unknown as { current: boolean },
        null as unknown as string,
        false
      ),
      ''
    );

    // Corrupted ref current values are sanitized instead of coerced/throwing
    const textRef = { current: 999 as unknown as string };
    const finishedRef = { current: 'not-a-bool' as unknown as boolean };
    const afterReset = applyTranscriptTurnChunk(textRef, finishedRef, 'fresh start', 0 as unknown as boolean);
    assert.equal(afterReset, 'fresh start');
    assert.equal(textRef.current, 'fresh start');
    assert.equal(finishedRef.current, false);

    // Non-string incoming chunk preserves existing buffer and normalizes finished to boolean
    const preserved = applyTranscriptTurnChunk(
      textRef,
      finishedRef,
      {} as unknown as string,
      1 as unknown as boolean
    );
    assert.equal(preserved, 'fresh start');
    assert.equal(textRef.current, 'fresh start');
    assert.equal(finishedRef.current, true);

    // Next turn clears prior buffer once finishedRef.current === true
    const next = applyTranscriptTurnChunk(textRef, finishedRef, 'next turn', false);
    assert.equal(next, 'next turn');
    assert.equal(textRef.current, 'next turn');
    assert.equal(finishedRef.current, false);
  });

  it('filterVisibleYears strips malformed entries and fails closed on non-empty invalid activeYears', () => {
    assert.deepEqual(filterVisibleYears(null as unknown as string[], ['2026']), []);
    assert.deepEqual(filterVisibleYears(undefined as unknown as string[], []), []);
    assert.deepEqual(filterVisibleYears('2026' as unknown as string[], ['2026']), []);

    const mixedYears = ['2024', '', '   ', null, undefined, 2025, '2026'] as unknown as string[];
    assert.deepEqual(filterVisibleYears(mixedYears, []), ['2024', '2026']);
    assert.deepEqual(filterVisibleYears(mixedYears, null as unknown as string[]), ['2024', '2026']);

    // Non-empty activeYears containing only invalid entries fails closed to []
    const invalidActive = ['', '   ', null, undefined, 2024] as unknown as string[];
    assert.deepEqual(filterVisibleYears(mixedYears, invalidActive), []);
    assert.deepEqual(filterVisibleYears(['2024', '2026'], invalidActive), []);

    // Mixed valid/invalid activeYears keeps only valid matching years in original order
    const mixedActive = ['2026', '', null, '2024', '1999'] as unknown as string[];
    assert.deepEqual(filterVisibleYears(mixedYears, mixedActive), ['2024', '2026']);
  });

  it('App URL filter helpers handle malformed inputs, hash precedence, and station deduplication', () => {
    const merged = parseUrlFilterParams(
      '?tab=stats&station=cb1101',
      '#/map?tab=help&compare=cb1142'
    );
    assert.equal(merged.get('tab'), 'stats'); // search overrides hash
    assert.equal(merged.get('station'), 'cb1101');
    assert.equal(merged.get('compare'), 'cb1142');

    const inlineHash = parseUrlFilterParams(
      '?station=cb1101#/analytics?compare=cb1142',
      ''
    );
    assert.equal(inlineHash.get('station'), 'cb1101');
    assert.equal(inlineHash.get('compare'), 'cb1142');

    assert.equal(parseUrlFilterParams(null as unknown as string, null as unknown as string).toString(), '');

    assert.equal(parseTabFromUrl('/stats', '', ''), 'analytics');
    assert.equal(parseTabFromUrl('/api-docs', '', ''), 'docs');
    assert.equal(parseTabFromUrl('/', '', '#/hotspots'), 'hotspots');
    assert.equal(parseTabFromUrl('/unknown', '?tab=invalid', '#/unknown'), 'dashboard');
    assert.equal(parseTabFromUrl(null as unknown as string, null as unknown as string), 'dashboard');

    assert.equal(sanitizeStationParam(' cb1101 '), 'CB1101');
    assert.equal(sanitizeStationParam('INVALID'), '');
    assert.equal(sanitizeStationParam(null), '');
    assert.equal(sanitizeStationParam(undefined), '');
    assert.equal(sanitizeStationParam(123 as unknown as string), '');

    assert.deepEqual(
      parseFilterStateFromUrl('/map', '?station=cb1101&compare=cb1101', ''),
      { tab: 'hotspots', station: 'CB1101', compare: '' }
    );
    assert.deepEqual(
      parseFilterStateFromUrl('/map', '?station=cb1101&compare=cb1142', ''),
      { tab: 'hotspots', station: 'CB1101', compare: 'CB1142' }
    );
    assert.deepEqual(
      parseFilterStateFromUrl('/', '?station=bad&compare=cb1142', ''),
      { tab: 'dashboard', station: '', compare: 'CB1142' }
    );
  });
});
