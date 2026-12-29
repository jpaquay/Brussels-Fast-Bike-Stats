import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  applyTranscriptTurnChunk,
  base64ToPcmFloat32,
  computeNextPlayTime,
  float32ToPcm16,
  mergeTranscriptChunk,
  pcmToBase64,
  resolveLiveVoiceWsUrl,
} from '../src/hooks/useLiveVoice';

describe('useLiveVoice transcription turn buffering (PR #6 regression)', () => {
  it('preserves all prior input chunks when the final chunk arrives with finished=true', () => {
    const inputTurnTextRef = { current: '' };
    const inputTurnFinishedRef = { current: false };

    const chunks = [
      { text: 'How many cyclists', finished: false },
      { text: 'passed Rue de la Loi', finished: false },
      { text: 'this morning?', finished: true },
    ];

    const emitted: string[] = [];
    for (const chunk of chunks) {
      const merged = applyTranscriptTurnChunk(
        inputTurnTextRef,
        inputTurnFinishedRef,
        chunk.text,
        chunk.finished
      );
      emitted.push(merged);
    }

    assert.deepEqual(emitted, [
      'How many cyclists',
      'How many cyclists passed Rue de la Loi',
      'How many cyclists passed Rue de la Loi this morning?',
    ]);
    assert.equal(inputTurnTextRef.current, 'How many cyclists passed Rue de la Loi this morning?');
    assert.equal(inputTurnFinishedRef.current, true);

    // The next turn starts cleanly because the previous turn finished.
    const nextTurn = applyTranscriptTurnChunk(
      inputTurnTextRef,
      inputTurnFinishedRef,
      'And yesterday?',
      false
    );
    assert.equal(nextTurn, 'And yesterday?');
    assert.equal(inputTurnTextRef.current, 'And yesterday?');
    assert.equal(inputTurnFinishedRef.current, false);
  });

  it('preserves all prior output chunks when the final chunk arrives with finished=true (non-empty and empty final)', () => {
    const outputTurnTextRef = { current: '' };
    const outputTurnFinishedRef = { current: false };

    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, 'Rue de la Loi recorded', false),
      'Rue de la Loi recorded'
    );
    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, '1,420 cyclists', false),
      'Rue de la Loi recorded 1,420 cyclists'
    );
    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, 'by 09:00.', true),
      'Rue de la Loi recorded 1,420 cyclists by 09:00.'
    );
    assert.equal(outputTurnFinishedRef.current, true);

    // Next turn ending with an empty finished=true sentinel chunk must still preserve accumulated chunks.
    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, 'Peak hour was', false),
      'Peak hour was'
    );
    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, '08:00 to 09:00.', false),
      'Peak hour was 08:00 to 09:00.'
    );
    assert.equal(
      applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, '', true),
      'Peak hour was 08:00 to 09:00.'
    );
    assert.equal(outputTurnTextRef.current, 'Peak hour was 08:00 to 09:00.');
    assert.equal(outputTurnFinishedRef.current, true);
  });

  it('isolates interleaved input and output turns and resets output cleanly after interruption', () => {
    const inputTurnTextRef = { current: '' };
    const inputTurnFinishedRef = { current: false };
    const outputTurnTextRef = { current: '' };
    const outputTurnFinishedRef = { current: false };

    const user1 = applyTranscriptTurnChunk(inputTurnTextRef, inputTurnFinishedRef, 'Compare Loi', false);
    const user2 = applyTranscriptTurnChunk(inputTurnTextRef, inputTurnFinishedRef, 'and Belliard', true);
    assert.equal(user1, 'Compare Loi');
    assert.equal(user2, 'Compare Loi and Belliard');

    const bot1 = applyTranscriptTurnChunk(outputTurnTextRef, outputTurnFinishedRef, 'Loi leads Belliard', false);
    assert.equal(bot1, 'Loi leads Belliard');

    // Simulate barge-in interruption marking output turn finished.
    outputTurnFinishedRef.current = true;

    const botAfterInterrupt = applyTranscriptTurnChunk(
      outputTurnTextRef,
      outputTurnFinishedRef,
      'Sure, focusing on Belliard only.',
      true
    );
    assert.equal(botAfterInterrupt, 'Sure, focusing on Belliard only.');
    // Input turn buffer remains untouched by output updates.
    assert.equal(inputTurnTextRef.current, 'Compare Loi and Belliard');
  });

  it('merges punctuation and cumulative prefix chunks cleanly', () => {
    assert.equal(mergeTranscriptChunk('Hello', ', Brussels!'), 'Hello, Brussels!');
    assert.equal(mergeTranscriptChunk('Rue de', 'Rue de la Loi'), 'Rue de la Loi');
    assert.equal(mergeTranscriptChunk('Existing', '   '), 'Existing');
  });

  it('guards PCM conversion, base64 decoding, and playback scheduling against corrupt/NaN inputs', () => {
    const pcm = float32ToPcm16(new Float32Array([NaN, Infinity, -Infinity, 0.5, -1, 1]));
    assert.deepEqual(Array.from(pcm), [0, 0, 0, 16384, -32768, 32767]);

    const b64 = pcmToBase64(new Float32Array([NaN, Infinity, 0]));
    const decoded = base64ToPcmFloat32(b64);
    assert.equal(decoded.length, 3);
    assert.deepEqual(Array.from(decoded), [0, 0, 0]);

    assert.equal(base64ToPcmFloat32('!!!not-base64!!!').length, 0);
    assert.equal(base64ToPcmFloat32('').length, 0);
    assert.equal(base64ToPcmFloat32(null as unknown as string).length, 0);

    const t1 = computeNextPlayTime(NaN, NaN, NaN);
    assert.equal(Number.isFinite(t1), true);
    assert.ok(t1 >= 0);

    const t2 = computeNextPlayTime(1.0, 2.5, 0.02);
    assert.equal(t2, 2.5);
  });

  it('retries /api/voice-config after a transient failure instead of caching fallback permanently', async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    try {
      globalThis.fetch = (async () => {
        calls++;
        if (calls === 1) {
          throw new Error('transient network error');
        }
        return new Response(JSON.stringify({ wsUrl: 'wss://voice.example.test/live' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const first = await resolveLiveVoiceWsUrl('fr');
      assert.match(first, /^ws:\/\/localhost\/live\?lang=fr$/);

      const second = await resolveLiveVoiceWsUrl('nl');
      assert.equal(second, 'wss://voice.example.test/live?lang=nl');
      assert.equal(calls, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
