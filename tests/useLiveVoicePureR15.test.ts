import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  float32ToPcm16,
  pcm16BufferToBase64,
  pcmToBase64,
  base64ToPcmFloat32,
  computeNextPlayTime,
  parseGoAwayDelayMs,
  mergeTranscriptChunk,
  applyTranscriptTurnChunk,
} from '../src/hooks/useLiveVoice';

describe('useLiveVoice Pure Helper Functions R15 Tests', () => {
  it('float32ToPcm16 converts Float32Array to Int16Array safely and clamps out-of-range/non-finite samples', () => {
    const input = new Float32Array([-1.5, -1.0, 0.0, 0.5, 1.0, 1.5, NaN, Infinity]);
    const pcm = float32ToPcm16(input);
    assert.equal(pcm.length, input.length);
    assert.equal(pcm[0], -0x8000);
    assert.equal(pcm[1], -0x8000);
    assert.equal(pcm[2], 0);
    assert.equal(pcm[4], 0x7fff);
    assert.equal(pcm[5], 0x7fff);
    assert.equal(pcm[6], 0); // NaN -> 0
    assert.equal(pcm[7], 0); // non-finite Infinity -> 0

    // Edge cases: empty / null / non-array inputs
    assert.equal(float32ToPcm16(null as any).length, 0);
    assert.equal(float32ToPcm16(undefined as any).length, 0);
    assert.equal(float32ToPcm16(new Float32Array(0)).length, 0);
  });

  it('pcm16BufferToBase64 and base64ToPcmFloat32 round-trip PCM audio correctly', () => {
    assert.equal(pcm16BufferToBase64(null as any), '');
    assert.equal(pcm16BufferToBase64(new ArrayBuffer(0)), '');

    const original = new Float32Array([0.0, 0.5, -0.5]);
    const base64 = pcmToBase64(original);
    assert.ok(typeof base64 === 'string');
    assert.ok(base64.length > 0);

    const decoded = base64ToPcmFloat32(base64);
    assert.equal(decoded.length, original.length);
    assert.ok(Math.abs(decoded[0] - original[0]) < 1e-4);
    assert.ok(Math.abs(decoded[1] - original[1]) < 1e-4);
    assert.ok(Math.abs(decoded[2] - original[2]) < 1e-4);

    assert.equal(base64ToPcmFloat32('invalid-base64!@#$').length, 0);
    assert.equal(base64ToPcmFloat32(null as any).length, 0);
  });

  it('computeNextPlayTime computes gapless Web Audio schedule time correctly', () => {
    assert.equal(computeNextPlayTime(10, 5, 0.02), 10.02);
    assert.equal(computeNextPlayTime(10, 15, 0.02), 15);
    assert.equal(computeNextPlayTime(NaN, 15, 0.02), 15);
  });

  it('parseGoAwayDelayMs parses duration strings into safe millisecond delays', () => {
    assert.equal(parseGoAwayDelayMs('500ms'), 150); // clamped to min 150
    assert.equal(parseGoAwayDelayMs('2s'), 250); // clamped to min 250
    assert.equal(parseGoAwayDelayMs('10s'), 1000);
    assert.equal(parseGoAwayDelayMs(null), 400);
    assert.equal(parseGoAwayDelayMs('invalid'), 400);
  });

  it('mergeTranscriptChunk merges incremental speech transcription chunks cleanly', () => {
    assert.equal(mergeTranscriptChunk('', 'hello'), 'hello');
    assert.equal(mergeTranscriptChunk('hello', 'world'), 'hello world');
    assert.equal(mergeTranscriptChunk('hello', ' hello world'), 'hello world');
    assert.equal(mergeTranscriptChunk('hello', ', world'), 'hello, world');
    assert.equal(mergeTranscriptChunk('', '   '), '');
  });

  it('applyTranscriptTurnChunk manages turn buffers and finished state correctly', () => {
    const textRef = { current: 'hello' };
    const finishedRef = { current: false };

    const res1 = applyTranscriptTurnChunk(textRef, finishedRef, 'world', false);
    assert.equal(res1, 'hello world');
    assert.equal(textRef.current, 'hello world');

    finishedRef.current = true;
    const res2 = applyTranscriptTurnChunk(textRef, finishedRef, 'new turn', true);
    assert.equal(res2, 'new turn');
  });
});
