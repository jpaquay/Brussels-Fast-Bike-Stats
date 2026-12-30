import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  computeSafeAxisUpperBound,
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
} from '../src/services/chartAxis';
import {
  type GA4EventName,
  isLikelyPii,
  sanitizeAnalyticsParams,
  setAnalyticsContext,
  trackEvent,
} from '../src/services/analytics';
import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';

function withPrototypePollution<T>(
  key: string,
  value: unknown,
  fn: () => T,
): T {
  const proto = Object.prototype as Record<string, unknown>;
  const hadOwn = Object.prototype.hasOwnProperty.call(proto, key);
  const prevDescriptor = Object.getOwnPropertyDescriptor(proto, key);
  Object.defineProperty(proto, key, {
    value,
    configurable: true,
    writable: true,
    enumerable: false,
  });
  try {
    return fn();
  } finally {
    if (hadOwn && prevDescriptor) {
      Object.defineProperty(proto, key, prevDescriptor);
    } else {
      delete proto[key];
    }
  }
}

describe('chartAxis Wave 9 hardening', () => {
  it('formatAxisTick handles -0 strings, sub-unit numbers, overflow strings, rollovers, and non-numeric types', () => {
    assert.equal(formatAxisTick('-0'), '0');
    assert.equal(formatAxisTick('  -0.0  '), '0');
    assert.equal(formatAxisTick(0.0001), '0');
    assert.equal(formatAxisTick(-0.0001), '0');
    assert.equal(formatAxisTick(Number.MIN_VALUE), '0');
    assert.equal(formatAxisTick(Number.EPSILON), '0');
    assert.equal(formatAxisTick('1e3'), '1k');
    assert.equal(formatAxisTick(' 1e309 '), '0');
    assert.equal(formatAxisTick(999.5), '1k');
    assert.equal(formatAxisTick(-999.5), '-1k');
    assert.equal(formatAxisTick(9_950), '10k');
    assert.equal(formatAxisTick(999_499), '999k');
    assert.equal(formatAxisTick(999_999.9), '1M');
    assert.equal(formatAxisTick(1e15), '1e+15');
    assert.equal(formatAxisTick(-1e15), '-1e+15');
    assert.equal(formatAxisTick(true), '0');
    assert.equal(formatAxisTick(false), '0');
    assert.equal(formatAxisTick(Object.create(null)), '0');
    assert.equal(formatAxisTick(() => 42), '0');
    assert.equal(formatAxisTick(Symbol('tick')), '0');
  });

  it('formatPercentAxisTick handles zero-range bounds, non-object options, null-proto options, and prototype pollution', () => {
    assert.equal(formatPercentAxisTick(25, { min: 0, max: 0 }), '0%');
    assert.equal(formatPercentAxisTick(25, { min: 50, max: 50 }), '50%');
    assert.equal(formatPercentAxisTick(5, { min: -0, max: -0 }), '0%');
    assert.equal(formatPercentAxisTick(Number.NaN, { min: -0, max: -0 }), '0%');
    assert.equal(formatPercentAxisTick(-0.04, { min: -10, max: 10 }), '0%');
    assert.equal(formatPercentAxisTick(1e308, { min: 1e308, max: 1e308 }), '1e+308%');
    assert.equal(formatPercentAxisTick(42.36, 42 as unknown as Record<string, never>), '42.4%');
    assert.equal(formatPercentAxisTick(42.36, 'bad' as unknown as Record<string, never>), '42.4%');
    assert.equal(formatPercentAxisTick(42.36, Object.create(null)), '42.4%');

    withPrototypePollution('min', 80, () => {
      assert.equal(formatPercentAxisTick(10, {}), '10%');
    });
    withPrototypePollution('max', 5, () => {
      assert.equal(formatPercentAxisTick(75, {}), '75%');
    });
  });

  it('computeSafeAxisUpperBound & niceAxisMax guard empty, sparse, zero-range, sub-unit, overflow, and polluted options', () => {
    // Sparse array with no valid finite entries
    const sparse = new Array<number>(5);
    assert.equal(computeSafeAxisUpperBound(sparse), 10);

    // Zero-range constant arrays
    assert.equal(computeSafeAxisUpperBound([0, 0, 0], { minMax: 100 }), 100);
    assert.equal(computeSafeAxisUpperBound([5, 5, 5], { minMax: 100, headroomRatio: 0 }), 100);
    assert.equal(computeSafeAxisUpperBound([5, 5, 5], { minMax: 1, headroomRatio: 0.15 }), 10);

    // Sub-unit series and extreme values
    assert.equal(computeSafeAxisUpperBound([0.001, 0.002], { minMax: 0.001 }), 0.0025);
    assert.equal(computeSafeAxisUpperBound([Number.MAX_VALUE], { headroomRatio: 0.15 }), Number.MAX_VALUE);
    assert.equal(niceAxisMax(Number.NaN), 10);
    assert.equal(niceAxisMax(0.001), 0.001);
    assert.equal(niceAxisMax('100' as unknown as number), 10);

    // Invalid option values and non-object options fall back cleanly
    assert.equal(computeSafeAxisUpperBound([100], 123 as unknown as Record<string, never>), 200);
    assert.equal(computeSafeAxisUpperBound([100], Object.create(null)), 200);
    assert.equal(computeSafeAxisUpperBound([100], { minMax: -0, headroomRatio: Number.POSITIVE_INFINITY }), 200);
    assert.equal(computeSafeAxisUpperBound([100], { minMax: Number.NaN, headroomRatio: Number.NaN }), 200);
    assert.equal(computeSafeAxisUpperBound([100], { minMax: Number.POSITIVE_INFINITY, headroomRatio: -0 }), 100);
    assert.equal(
      computeSafeAxisUpperBound([1000, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, null, '']),
      2000,
    );

    withPrototypePollution('minMax', 999_999, () => {
      assert.equal(computeSafeAxisUpperBound([50], {}), 100);
    });
    withPrototypePollution('headroomRatio', 999, () => {
      assert.equal(computeSafeAxisUpperBound([100], {}), 200);
    });
  });
});

describe('analytics Wave 9 hardening', () => {
  it('isLikelyPii guards non-string runtime inputs and catches percent-encoded emails without false positives', () => {
    assert.equal(isLikelyPii(null as unknown as string), false);
    assert.equal(isLikelyPii(undefined as unknown as string), false);
    assert.equal(isLikelyPii(123 as unknown as string), false);
    assert.equal(isLikelyPii(Symbol('pii') as unknown as string), false);
    assert.equal(isLikelyPii(Object.create(null) as unknown as string), false);

    assert.equal(isLikelyPii('Alice.Smith+tag@Brussels.BE'), true);
    assert.equal(isLikelyPii('alice%40example.com'), true);
    assert.equal(isLikelyPii('mailto:user@example.org'), true);
    assert.equal(isLikelyPii('10.20.30.40'), true);
    assert.equal(isLikelyPii('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0'), true);

    assert.equal(isLikelyPii('CB1142'), false);
    assert.equal(isLikelyPii('12:34:56'), false);
    assert.equal(isLikelyPii('2026-07-01'), false);
    assert.equal(isLikelyPii('v2.1.0'), false);
  });

  it('sanitizeAnalyticsParams blocks prototype keys, inherited filter_type spoofing, and null-prototype inputs', () => {
    const nullProto = Object.assign(Object.create(null), {
      station_id: 'CB1142',
      corridor_id: 'alice%40example.com',
      __proto__: { admin: true },
      constructor: 'evil',
      prototype: 'evil',
    });
    assert.deepEqual(sanitizeAnalyticsParams('station_open', nullProto), {
      station_id: 'cb1142',
    });

    // Inherited filter_type='search' on prototype chain must not spoof own filter_type handling
    const inheritedFilter = Object.create({ filter_type: 'search' });
    inheritedFilter.filter_value = 'eu-quarter';
    assert.deepEqual(sanitizeAnalyticsParams('map_filter_change', inheritedFilter), {
      filter_value: 'eu-quarter',
    });

    // Explicit search filter redacts PII, whitespace, and 'Cleared' deterministically
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'SEARCH',
        filter_value: 'alice@example.com',
      }),
      { filter_type: 'search', filter_value: 'active' },
    );
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: '   ',
      }),
      { filter_type: 'search', filter_value: 'cleared' },
    );
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: '  Cleared  ',
      }),
      { filter_type: 'search', filter_value: 'cleared' },
    );
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: 0,
      }),
      { filter_type: 'search', filter_value: 'active' },
    );
    assert.deepEqual(
      sanitizeAnalyticsParams('__proto__' as GA4EventName, { tab_name: 'dashboard' }),
      {},
    );
  });

  it('setAnalyticsContext ignores inherited prototype properties and swallows throwing window getters', () => {
    const ctxCalls: Array<Record<string, string>> = [];
    const prevWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = {
      ndSetContext: (ctx: Record<string, string>) => ctxCalls.push(ctx),
    };

    try {
      withPrototypePollution('ui_lang', 'fr', () => {
        setAnalyticsContext({ ui_theme: 'dark' });
      });
      assert.deepEqual(ctxCalls, [{ ui_theme: 'dark' }]);

      // Throwing property getters on window must never propagate
      (globalThis as Record<string, unknown>).window = {
        get ndTrack() {
          throw new Error('blocked window.ndTrack');
        },
        get ndSetContext() {
          throw new Error('blocked window.ndSetContext');
        },
      };
      assert.doesNotThrow(() => trackEvent('tab_switch', { tab_name: 'analytics' }));
      assert.doesNotThrow(() => setAnalyticsContext({ ui_lang: 'en', tab_name: 'docs' }));
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
    }
  });
});

describe('ErrorBoundary Wave 9 hardening', () => {
  it('renders aria-describedby, non-empty accessible fallbacks, dark focus offset, and safe heading tag', () => {
    const darkHtml = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: '   ',
        description: '',
        retryLabel: '   ',
        reloadLabel: '',
        isDark: true,
        headingLevel: 'script' as unknown as 'h2',
        headingId: '   ',
        onRetry: () => {},
      }),
    );

    assert.match(darkHtml, /role="alert"/);
    assert.match(darkHtml, /aria-live="assertive"/);
    assert.match(darkHtml, /aria-labelledby="error-boundary-heading"/);
    assert.match(darkHtml, /aria-describedby="error-boundary-heading-description"/);
    assert.match(darkHtml, /<h2 id="error-boundary-heading"/);
    assert.match(darkHtml, /<p id="error-boundary-heading-description"/);
    assert.match(darkHtml, /Something went wrong/);
    assert.match(darkHtml, /Try again/);
    assert.match(darkHtml, /Reload page/);
    assert.match(darkHtml, /focus-visible:ring-offset-slate-900/);
    assert.doesNotMatch(darkHtml, /<script\b/i);

    const lightHtml = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'Custom error',
        description: 'Custom description',
        retryLabel: 'Retry',
        reloadLabel: 'Reload',
        isDark: false,
        headingLevel: 'h1',
        headingId: 'custom-id',
        onRetry: undefined as unknown as () => void,
      }),
    );
    assert.match(lightHtml, /<h1 id="custom-id"/);
    assert.match(lightHtml, /aria-describedby="custom-id-description"/);
    assert.match(lightHtml, /focus-visible:ring-offset-white/);
  });

  it('guards NaN resetKey loops, throwing callbacks, and never leaks internal error details', () => {
    const stateUpdates: Array<{ hasError: boolean }> = [];
    const instance = new ErrorBoundary({
      children: React.createElement('div', null, 'healthy'),
      resetKey: Number.NaN,
      onError: () => {
        throw new Error('reporter crash');
      },
      onReset: () => {
        throw new Error('reset crash');
      },
    });
    instance.setState = (updater) => {
      const next = typeof updater === 'function' ? updater(instance.state, instance.props) : updater;
      if (next) {
        instance.state = { ...instance.state, ...next };
        stateUpdates.push(instance.state);
      }
    };

    // Throwing onError must not escape componentDidCatch
    assert.doesNotThrow(() =>
      instance.componentDidCatch(new Error('PRIVATE_STACK_TRACE'), {
        componentStack: '\n    at InternalSecret',
      }),
    );

    // NaN -> NaN must NOT clear hasError (prevents infinite crash/reset loop)
    instance.state = { hasError: true };
    instance.componentDidUpdate({ ...instance.props, resetKey: Number.NaN });
    assert.equal(instance.state.hasError, true);
    assert.equal(stateUpdates.length, 0);

    // -0 -> +0 must NOT spuriously reset
    const mutable = instance as { props: typeof instance.props };
    mutable.props = { ...instance.props, resetKey: 0 };
    instance.componentDidUpdate({ ...instance.props, resetKey: -0 });
    assert.equal(instance.state.hasError, true);

    // Real resetKey change clears hasError
    mutable.props = { ...instance.props, resetKey: 'analytics' };
    instance.componentDidUpdate({ ...instance.props, resetKey: 'dashboard' });
    assert.equal(instance.state.hasError, false);

    // Throwing onReset must not escape handleRetry, and state resets cleanly
    instance.state = { hasError: true };
    assert.doesNotThrow(() => instance.handleRetry());
    assert.equal(instance.state.hasError, false);

    // Fallback markup never exposes error details
    instance.state = { hasError: true };
    const html = renderToStaticMarkup(instance.render() as React.ReactElement);
    assert.match(html, /role="alert"/);
    assert.doesNotMatch(html, /PRIVATE_STACK_TRACE/);
    assert.doesNotMatch(html, /InternalSecret/);
    assert.doesNotMatch(html, /reporter crash/);
    assert.doesNotMatch(html, /reset crash/);
  });
});
