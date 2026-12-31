import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';

process.env.SKIP_STANDALONE_START = '1';

import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis.ts';

import {
  sanitizeDateRange,
  isQuotaError,
  pruneCacheDirIfNeeded,
} from '../src/services/historyStorage.ts';

describe('[BFBS-SW-HISTORY-R35] Offline TS edge tests for service worker, history, and chart axis helpers', () => {
  it('public/sw.js helper functions handle edge cases (bypasses, headers, freshness, cacheability)', () => {
    const swPath = path.resolve(process.cwd(), 'public', 'sw.js');
    assert.equal(fs.existsSync(swPath), true);
    const swCode = fs.readFileSync(swPath, 'utf8');

    const sandbox: any = {
      URL,
      Headers,
      Response,
      Request,
      Date,
      Number,
      String,
      Boolean,
      Array,
      Math,
      Promise,
      JSON,
      console,
      setTimeout,
      clearTimeout,
    };
    sandbox.self = {
      addEventListener: () => {},
    };
    vm.createContext(sandbox);
    vm.runInContext(swCode, sandbox);

    const isBypassedPath = sandbox.isBypassedPath;
    const shouldBypassCacheStorage = sandbox.shouldBypassCacheStorage;
    const hasVaryStar = sandbox.hasVaryStar;
    const isFreshEnough = sandbox.isFreshEnough;
    const isCacheableBasicResponse = sandbox.isCacheableBasicResponse;

    assert.equal(typeof isBypassedPath, 'function');
    assert.equal(typeof shouldBypassCacheStorage, 'function');
    assert.equal(typeof hasVaryStar, 'function');
    assert.equal(typeof isFreshEnough, 'function');
    assert.equal(typeof isCacheableBasicResponse, 'function');

    // Test isBypassedPath edge cases
    assert.equal(isBypassedPath('/api/ai/test'), true);
    assert.equal(isBypassedPath('/api/chat'), true);
    assert.equal(isBypassedPath('/api/admin/users'), true);
    assert.equal(isBypassedPath('/api/healthz'), true);
    assert.equal(isBypassedPath('/api/export.csv'), true);
    assert.equal(isBypassedPath('/live'), true);
    assert.equal(isBypassedPath('/docs'), true);
    assert.equal(isBypassedPath('/api-docs'), true);
    assert.equal(isBypassedPath('/api/gracq'), true);
    assert.equal(isBypassedPath('/api/gemini'), true);
    assert.equal(isBypassedPath('/api/assistant'), true);
    assert.equal(isBypassedPath('//api/ai/'), true); // double slash normalization
    assert.equal(isBypassedPath('/api/corridors'), false);
    assert.equal(isBypassedPath('/%E0%A4%A'), true); // malformed URI throws and returns true by design

    // Test shouldBypassCacheStorage edge cases
    const resNoStore = new Response('ok', { headers: { 'Cache-Control': 'no-store' } });
    assert.equal(shouldBypassCacheStorage(resNoStore), true);

    const resPrivate = new Response('ok', { headers: { 'Cache-Control': 'private, max-age=0' } });
    assert.equal(shouldBypassCacheStorage(resPrivate), true);

    const resCookie = new Response('ok', { headers: { 'Set-Cookie': 'session=xyz' } });
    assert.equal(shouldBypassCacheStorage(resCookie), true);

    const resClean = new Response('ok', { headers: { 'Cache-Control': 'public, max-age=3600' } });
    assert.equal(shouldBypassCacheStorage(resClean), false);

    // Test hasVaryStar
    const resVaryStar = new Response('ok', { headers: { 'Vary': 'Accept-Encoding, *' } });
    assert.equal(hasVaryStar(resVaryStar), true);

    const resVaryNormal = new Response('ok', { headers: { 'Vary': 'Accept-Encoding' } });
    assert.equal(hasVaryStar(resVaryNormal), false);

    // Test isFreshEnough
    const now = Date.now();
    const resFresh = new Response('ok', { headers: { 'x-sw-cached-at': String(now - 1000) } });
    assert.equal(isFreshEnough(resFresh), true);

    const resStale = new Response('ok', { headers: { 'x-sw-cached-at': String(now - 7200_000) } });
    assert.equal(isFreshEnough(resStale), false);

    const resBadHeader = new Response('ok', { headers: { 'x-sw-cached-at': 'not-a-number' } });
    assert.equal(isFreshEnough(resBadHeader), false);

    // Test isCacheableBasicResponse
    const basicOk = new Response('ok', { status: 200 });
    Object.defineProperty(basicOk, 'type', { value: 'basic' });
    assert.equal(isCacheableBasicResponse(basicOk), true);

    const basic204 = new Response(null, { status: 204 });
    Object.defineProperty(basic204, 'type', { value: 'basic' });
    assert.equal(isCacheableBasicResponse(basic204), false);

    const opaqueRes = new Response('ok', { status: 200 });
    Object.defineProperty(opaqueRes, 'type', { value: 'opaque' });
    assert.equal(isCacheableBasicResponse(opaqueRes), false);
  });

  it('historyStorage helpers (sanitizeDateRange, isQuotaError, pruneCacheDirIfNeeded) handle deep edge cases', () => {
    // sanitizeDateRange edge cases
    const defaultRange = sanitizeDateRange('invalid', 'badend');
    assert.ok(defaultRange.startDate);
    assert.ok(defaultRange.endDate);

    // Invalid calendar month-end or day out of bounds
    const badCal = sanitizeDateRange('20260230', '20260331');
    assert.ok(badCal.startDate);

    // Future date clamping
    const futureRange = sanitizeDateRange('20250101', '20351231');
    assert.ok(futureRange.endDate);

    // Reversed range (start > end)
    const reversed = sanitizeDateRange('20260601', '20260501');
    assert.ok(reversed.startDate <= reversed.endDate);

    // Exceeding 370-day ceiling
    const hugeRange = sanitizeDateRange('20200101', '20261231');
    assert.ok(hugeRange.startDate);
    assert.ok(hugeRange.endDate);

    // isQuotaError checks
    assert.equal(isQuotaError({ code: 'ENOSPC' }), true);
    assert.equal(isQuotaError({ code: 'EDQUOT' }), true);
    assert.equal(isQuotaError({ name: 'QuotaExceededError' }), true);
    assert.equal(isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), true);
    assert.equal(isQuotaError(new Error('other error')), false);
    assert.equal(isQuotaError(null), false);

    // pruneCacheDirIfNeeded with protected files
    const tmpDir = path.join(os.tmpdir(), `bfbs-test-${Date.now()}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      const protectedFile = path.join(tmpDir, 'aggregated-stats-v2.json');
      fs.writeFileSync(protectedFile, '{}', 'utf-8');

      // Create extra files exceeding maxFiles = 2
      fs.writeFileSync(path.join(tmpDir, 'cache1.json'), '{}', 'utf-8');
      fs.writeFileSync(path.join(tmpDir, 'cache2.json'), '{}', 'utf-8');
      fs.writeFileSync(path.join(tmpDir, 'cache3.json'), '{}', 'utf-8');

      const removed = pruneCacheDirIfNeeded(tmpDir, 2, new Set(['aggregated-stats-v2.json']));
      assert.ok(removed >= 1);
      assert.equal(fs.existsSync(protectedFile), true); // protected file must never be removed
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  });

  it('chartAxis pure helpers handle extended boundary conditions', () => {
    // formatAxisTick
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(-0), '0');
    assert.equal(formatAxisTick(null), '0');
    assert.equal(formatAxisTick('invalid'), '0');
    assert.equal(formatAxisTick(999), '999');
    assert.equal(formatAxisTick(1500000000000000), '1.5e+15');

    // formatPercentAxisTick
    assert.equal(formatPercentAxisTick(150, { min: 0, max: 100 }), '100%');
    assert.equal(formatPercentAxisTick(-50, { min: 0, max: 100 }), '0%');
    assert.equal(formatPercentAxisTick(NaN, { min: 20, max: 80 }), '20%');

    // niceAxisMax
    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(-100), 10);
    assert.equal(niceAxisMax(7.5), 10);
    assert.equal(niceAxisMax(1250), 2000);

    // computeSafeAxisUpperBound
    assert.equal(computeSafeAxisUpperBound([]), 10);
    assert.equal(computeSafeAxisUpperBound([-10, -20]), 10);
    assert.equal(computeSafeAxisUpperBound([123], { minMax: 500 }), 500);
    assert.equal(computeSafeAxisUpperBound([1000], { headroomRatio: 0.2 }), 2000);
  });
});
