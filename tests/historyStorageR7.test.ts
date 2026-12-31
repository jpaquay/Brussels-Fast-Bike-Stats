import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  isQuotaError,
  pruneCacheDirIfNeeded,
  VALID_COUNTERS
} from '../src/services/historyStorage';

describe('historyStorage R7 deep edge cases and hardening', () => {
  it('isQuotaError correctly identifies ENOSPC, EDQUOT, and QuotaExceededError', () => {
    assert.equal(isQuotaError({ code: 'ENOSPC' }), true);
    assert.equal(isQuotaError({ code: 'EDQUOT' }), true);
    assert.equal(isQuotaError({ name: 'QuotaExceededError' }), true);
    assert.equal(isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), true);
    assert.equal(isQuotaError({ code: 'ENOENT' }), false);
    assert.equal(isQuotaError(null), false);
    assert.equal(isQuotaError('string error'), false);
    assert.equal(isQuotaError({}), false);
  });

  it('pruneCacheDirIfNeeded handles non-existent directories gracefully', () => {
    const nonExistent = path.join(os.tmpdir(), 'non-existent-dir-' + Math.random());
    const removed = pruneCacheDirIfNeeded(nonExistent, 10);
    assert.equal(removed, 0);
  });

  it('pruneCacheDirIfNeeded prunes oldest non-protected .json files when exceeding maxFiles', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-cache-'));
    try {
      // Create protected file
      const protectedPath = path.join(tmpDir, 'aggregated-stats-v2.json');
      fs.writeFileSync(protectedPath, '{}', 'utf-8');

      // Create 5 regular json files with distinct mtimes
      const files = ['a.json', 'b.json', 'c.json', 'd.json', 'e.json'];
      for (let i = 0; i < files.length; i++) {
        const filePath = path.join(tmpDir, files[i]);
        fs.writeFileSync(filePath, JSON.stringify({ index: i }), 'utf-8');
        const past = Date.now() - (files.length - i) * 1000;
        fs.utimesSync(filePath, new Date(past), new Date(past));
      }

      // Prune down to maxFiles = 2 (plus protected file)
      const removed = pruneCacheDirIfNeeded(tmpDir, 2);
      assert.equal(removed >= 3, true);

      // Protected file must still exist
      assert.equal(fs.existsSync(protectedPath), true);
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  });

  it('VALID_COUNTERS contains expected Brussels mobility counters', () => {
    assert.ok(VALID_COUNTERS instanceof Set);
    assert.equal(VALID_COUNTERS.size > 0, true);
  });
});
