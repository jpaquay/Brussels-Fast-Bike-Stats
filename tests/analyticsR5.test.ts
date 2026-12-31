import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  isLikelyPii,
  sanitizeAnalyticsValue,
  sanitizeAnalyticsParams,
  trackEvent,
  setAnalyticsContext,
} from '../src/services/analytics';

describe('Analytics Service R5 Comprehensive Edge Tests', () => {
  beforeEach(() => {
    // Mock window for Node.js test environment
    (globalThis as any).window = globalThis;
    delete (globalThis as any).ndTrack;
    delete (globalThis as any).ndSetContext;
  });

  afterEach(() => {
    delete (globalThis as any).window;
    delete (globalThis as any).ndTrack;
    delete (globalThis as any).ndSetContext;
  });

  describe('isLikelyPii', () => {
    it('detects standard email addresses', () => {
      assert.equal(isLikelyPii('user@example.com'), true);
      assert.equal(isLikelyPii('admin.name+tag@sub.domain.org'), true);
    });

    it('detects URL-encoded email addresses', () => {
      assert.equal(isLikelyPii('user%40example.com'), true);
    });

    it('detects JWT tokens', () => {
      assert.equal(isLikelyPii('eyJhbGciOiJIUzI1NiIsIklzIjoiU2Npb24ifQ.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ'), true);
    });

    it('detects IPv4 addresses', () => {
      assert.equal(isLikelyPii('192.168.1.1'), true);
      assert.equal(isLikelyPii('10.0.2.15'), true);
    });

    it('returns false for non-string, empty, and benign cycling / station IDs', () => {
      assert.equal(isLikelyPii(''), false);
      assert.equal(isLikelyPii(null as any), false);
      assert.equal(isLikelyPii(undefined as any), false);
      assert.equal(isLikelyPii(123 as any), false);
      assert.equal(isLikelyPii('CB1101'), false);
      assert.equal(isLikelyPii('central-corridor'), false);
      assert.equal(isLikelyPii('brussels-fast-bike-stats'), false);
      assert.equal(isLikelyPii('dashboard'), false);
    });
  });

  describe('sanitizeAnalyticsValue', () => {
    it('handles null, undefined, and non-finite numbers', () => {
      assert.equal(sanitizeAnalyticsValue(null), '');
      assert.equal(sanitizeAnalyticsValue(undefined), '');
      assert.equal(sanitizeAnalyticsValue(Number.NaN), '');
      assert.equal(sanitizeAnalyticsValue(Number.POSITIVE_INFINITY), '');
      assert.equal(sanitizeAnalyticsValue(Number.NEGATIVE_INFINITY), '');
    });

    it('handles objects, functions, and symbols', () => {
      assert.equal(sanitizeAnalyticsValue({}), '');
      assert.equal(sanitizeAnalyticsValue(() => {}), '');
      assert.equal(sanitizeAnalyticsValue(Symbol('test')), '');
    });

    it('normalizes, lowercases, and sanitizes strings and finite numbers', () => {
      assert.equal(sanitizeAnalyticsValue(42), '42');
      assert.equal(sanitizeAnalyticsValue('  Dashboard View!  '), '-dashboard-view-');
      assert.equal(sanitizeAnalyticsValue('Station_CB1101 North'), 'station_cb1101-north');
      assert.equal(sanitizeAnalyticsValue('a'.repeat(100)).length, 64);
    });
  });

  describe('sanitizeAnalyticsParams', () => {
    it('returns empty object for invalid event names', () => {
      assert.deepEqual(sanitizeAnalyticsParams('invalid_event' as any, { ui_lang: 'en' }), {});
    });

    it('returns empty object for null or non-object rawParams', () => {
      assert.deepEqual(sanitizeAnalyticsParams('tab_switch', null as any), {});
      assert.deepEqual(sanitizeAnalyticsParams('tab_switch', [] as any), {});
    });

    it('sanitizes valid event parameters and strips unallowlisted keys', () => {
      const clean = sanitizeAnalyticsParams('tab_switch', {
        tab_name: 'analytics',
        previous_tab: 'dashboard',
        ui_lang: 'fr',
        ui_theme: 'dark',
        rogue_secret_key: 'should-be-dropped',
      });
      assert.deepEqual(clean, {
        tab_name: 'analytics',
        previous_tab: 'dashboard',
        ui_lang: 'fr',
        ui_theme: 'dark',
      });
    });

    it('redacts PII values in parameters', () => {
      const clean = sanitizeAnalyticsParams('station_open', {
        station_id: 'user@example.com',
        corridor_id: 'central',
      });
      assert.deepEqual(clean, {
        corridor_id: 'central',
      });
    });

    it('handles map_filter_change search filter specially', () => {
      const cleanCleared = sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: 'cleared',
      });
      assert.deepEqual(cleanCleared, {
        filter_type: 'search',
        filter_value: 'cleared',
      });

      const cleanActive = sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: 'some free text search query with user@example.com',
      });
      assert.deepEqual(cleanActive, {
        filter_type: 'search',
        filter_value: 'active',
      });
    });
  });

  describe('trackEvent and setAnalyticsContext', () => {
    it('calls ndTrack when defined on globalThis', () => {
      let calledWith: [string, any] | null = null;
      (globalThis as any).ndTrack = (name: string, params: any) => {
        calledWith = [name, params];
      };

      trackEvent('theme_change', { ui_theme: 'dark', tab_name: 'dashboard' });
      assert.notEqual(calledWith, null);
      assert.equal(calledWith![0], 'theme_change');
      assert.deepEqual(calledWith![1], { ui_theme: 'dark', tab_name: 'dashboard' });
    });

    it('survives ndTrack throwing errors', () => {
      (globalThis as any).ndTrack = () => {
        throw new Error('Tracker crash');
      };

      assert.doesNotThrow(() => {
        trackEvent('theme_change', { ui_theme: 'light' });
      });
    });

    it('calls ndSetContext when defined on globalThis', () => {
      let contextCalled: any = null;
      (globalThis as any).ndSetContext = (ctx: any) => {
        contextCalled = ctx;
      };

      setAnalyticsContext({ ui_lang: 'nl', ui_theme: 'dark', tab_name: 'hotspots' });
      assert.deepEqual(contextCalled, {
        ui_lang: 'nl',
        ui_theme: 'dark',
        tab_name: 'hotspots',
      });
    });

    it('survives ndSetContext throwing errors and ignores invalid context', () => {
      (globalThis as any).ndSetContext = () => {
        throw new Error('Context crash');
      };

      assert.doesNotThrow(() => {
        setAnalyticsContext({ ui_lang: 'en' });
        setAnalyticsContext(null as any);
        setAnalyticsContext([] as any);
      });
    });
  });
});
