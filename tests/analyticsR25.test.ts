import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isLikelyPii,
  sanitizeAnalyticsValue,
  sanitizeAnalyticsParams,
  trackEvent,
  setAnalyticsContext,
  ALLOWED_GA4_EVENTS,
  ALLOWED_GA4_PARAMS,
} from '../src/services/analytics';

describe('Analytics Service R25: PII Guards, Sanitization & Event Tracking Edge Cases', () => {
  it('isLikelyPii detects email addresses, encoded emails, JWTs, and IPv4 addresses', () => {
    // Emails
    assert.equal(isLikelyPii('user@example.com'), true);
    assert.equal(isLikelyPii('TEST.user-123@sub.domain.org'), true);
    // Encoded emails
    assert.equal(isLikelyPii('user%40example.com'), true);
    // JWTs
    assert.equal(isLikelyPii('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ'), true);
    // IPv4 addresses
    assert.equal(isLikelyPii('192.168.1.1'), true);
    assert.equal(isLikelyPii('10.0.0.254'), true);

    // Safe strings
    assert.equal(isLikelyPii('eu-quarter'), false);
    assert.equal(isLikelyPii('CB1101'), false);
    assert.equal(isLikelyPii('dark'), false);
    assert.equal(isLikelyPii('en'), false);
    assert.equal(isLikelyPii(''), false);
    assert.equal(isLikelyPii(null as unknown as string), false);
    assert.equal(isLikelyPii(undefined as unknown as string), false);
  });

  it('sanitizeAnalyticsValue normalizes strings, handles non-finite numbers, and filters non-scalars', () => {
    assert.equal(sanitizeAnalyticsValue('EU Quarter Co'), 'eu-quarter-co');
    assert.equal(sanitizeAnalyticsValue('CB1101-Station'), 'cb1101-station');
    assert.equal(sanitizeAnalyticsValue(123), '123');
    assert.equal(sanitizeAnalyticsValue(NaN), '');
    assert.equal(sanitizeAnalyticsValue(Infinity), '');
    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue({}), '');
    assert.equal(sanitizeAnalyticsValue(() => {}), '');
    assert.equal(sanitizeAnalyticsValue(Symbol('test')), '');

    // Max length slicing (64 chars)
    const longStr = 'a'.repeat(100);
    assert.equal(sanitizeAnalyticsValue(longStr).length, 64);
  });

  it('sanitizeAnalyticsParams filters invalid events and keys, and sanitizes search filter values', () => {
    // Invalid event name returns empty
    const invalidEventRes = sanitizeAnalyticsParams('invalid_event_name' as any, { tab_name: 'dashboard' });
    assert.deepEqual(invalidEventRes, {});

    // Non-object rawParams returns empty
    const nonObjRes = sanitizeAnalyticsParams('tab_switch', null as any);
    assert.deepEqual(nonObjRes, {});

    const arrayRes = sanitizeAnalyticsParams('tab_switch', [] as any);
    assert.deepEqual(arrayRes, {});

    // Standard parameter sanitization & unknown param filtering
    const cleanParams = sanitizeAnalyticsParams('tab_switch', {
      tab_name: 'dashboard',
      previous_tab: 'analytics',
      ui_lang: 'en',
      ui_theme: 'dark',
      unknown_secret_param: 'user@example.com',
    });
    assert.deepEqual(cleanParams, {
      tab_name: 'dashboard',
      previous_tab: 'analytics',
      ui_lang: 'en',
      ui_theme: 'dark',
    });

    // map_filter_change search special anonymization
    const searchActive = sanitizeAnalyticsParams('map_filter_change', {
      filter_type: 'search',
      filter_value: 'Luxembourg station',
    });
    assert.deepEqual(searchActive, {
      filter_type: 'search',
      filter_value: 'active',
    });

    const searchCleared = sanitizeAnalyticsParams('map_filter_change', {
      filter_type: 'search',
      filter_value: 'cleared',
    });
    assert.deepEqual(searchCleared, {
      filter_type: 'search',
      filter_value: 'cleared',
    });

    const searchEmpty = sanitizeAnalyticsParams('map_filter_change', {
      filter_type: 'search',
      filter_value: '',
    });
    assert.deepEqual(searchEmpty, {
      filter_type: 'search',
      filter_value: 'cleared',
    });

    // PII in scalar param gets rejected
    const piiParamRes = sanitizeAnalyticsParams('station_open', {
      station_id: 'secret@example.com',
      corridor_id: 'eu-quarter',
    });
    assert.deepEqual(piiParamRes, {
      corridor_id: 'eu-quarter',
    });
  });

  it('trackEvent and setAnalyticsContext execute safely with window mocks and missing globals', () => {
    // Should not throw when window is undefined or functions are missing
    assert.doesNotThrow(() => {
      trackEvent('tab_switch', { tab_name: 'dashboard' });
      setAnalyticsContext({ ui_lang: 'en' });
    });

    // Mock window methods
    const trackedEvents: Array<{ name: string; params: Record<string, string> }> = [];
    const contextUpdates: Array<Record<string, string>> = [];

    const originalWindow = global.window;
    (global as any).window = {
      ndTrack: (name: string, params: Record<string, string>) => {
        trackedEvents.push({ name, params });
      },
      ndSetContext: (ctx: Record<string, string>) => {
        contextUpdates.push(ctx);
      },
    };

    try {
      trackEvent('theme_change', { ui_theme: 'dark' });
      assert.equal(trackedEvents.length, 1);
      assert.equal(trackedEvents[0].name, 'theme_change');
      assert.equal(trackedEvents[0].params.ui_theme, 'dark');

      setAnalyticsContext({ ui_theme: 'dark', ui_lang: 'fr' });
      assert.equal(contextUpdates.length, 1);
      assert.equal(contextUpdates[0].ui_theme, 'dark');
      assert.equal(contextUpdates[0].ui_lang, 'fr');

      // Throwing global handlers should be swallowed silently
      (global.window as any).ndTrack = () => {
        throw new Error('Analytics upstream failure');
      };
      assert.doesNotThrow(() => {
        trackEvent('theme_change', { ui_theme: 'light' });
      });
    } finally {
      (global as any).window = originalWindow;
    }
  });

  it('validates allowed GA4 event and parameter set definitions', () => {
    assert.ok(ALLOWED_GA4_EVENTS.includes('tab_switch'));
    assert.ok(ALLOWED_GA4_EVENTS.includes('station_open'));
    assert.ok(ALLOWED_GA4_PARAMS.includes('ui_lang'));
    assert.ok(ALLOWED_GA4_PARAMS.includes('station_id'));
  });
});
