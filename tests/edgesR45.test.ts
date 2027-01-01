import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  isLikelyPii,
  sanitizeAnalyticsValue,
  sanitizeAnalyticsParams,
  trackEvent,
  setAnalyticsContext,
} from '../src/services/analytics.ts';

import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis.ts';

describe('[BFBS-HARDEN-R45] analytics.ts fail-closed edge hardening', () => {
  it('blocks single-, double-, and multi-percent-encoded emails alongside standard PII without false positives', () => {
    assert.equal(isLikelyPii('user@example.com'), true);
    assert.equal(isLikelyPii('user%40example.com'), true);
    assert.equal(isLikelyPii('user%2540example.com'), true);
    assert.equal(isLikelyPii('user%252540example.com'), true);
    assert.equal(isLikelyPii('USER%2540EXAMPLE.BE'), true);
    assert.equal(
      isLikelyPii('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0'),
      true,
    );
    assert.equal(isLikelyPii('192.0.2.10'), true);

    assert.equal(isLikelyPii('CB1101'), false);
    assert.equal(isLikelyPii('eu-quarter'), false);
    assert.equal(isLikelyPii('2026-06-15'), false);
    assert.equal(isLikelyPii('v2.1.0'), false);
    assert.equal(isLikelyPii(''), false);
    assert.equal(isLikelyPii(null as unknown as string), false);

    assert.deepEqual(
      sanitizeAnalyticsParams('station_open', {
        station_id: 'user%2540example.com',
        corridor_id: 'eu-quarter',
      }),
      { corridor_id: 'eu-quarter' },
    );
  });

  it('sanitizeAnalyticsValue fails closed on non-finite numbers, objects, boxed strings, functions, and symbols', () => {
    assert.equal(sanitizeAnalyticsValue(Number.NaN), '');
    assert.equal(sanitizeAnalyticsValue(Number.POSITIVE_INFINITY), '');
    assert.equal(sanitizeAnalyticsValue(Number.NEGATIVE_INFINITY), '');
    assert.equal(sanitizeAnalyticsValue(-0), '0');
    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue({}), '');
    assert.equal(sanitizeAnalyticsValue(new String('user@example.com')), '');
    assert.equal(sanitizeAnalyticsValue(() => 'x'), '');
    assert.equal(sanitizeAnalyticsValue(Symbol('s')), '');
    assert.equal(sanitizeAnalyticsValue('a'.repeat(120)).length, 64);
  });

  it('sanitizeAnalyticsParams fails closed on throwing getters, throwing ownKeys proxy, and mutating filter_type getters', () => {
    const throwingStation = Object.defineProperty({}, 'station_id', {
      enumerable: true,
      get() {
        throw new Error('getter failure');
      },
    }) as Record<string, unknown>;
    throwingStation.corridor_id = 'canal';
    assert.deepEqual(sanitizeAnalyticsParams('station_open', throwingStation), {
      corridor_id: 'canal',
    });

    const throwingFilterType = Object.defineProperty({}, 'filter_type', {
      enumerable: true,
      get() {
        throw new Error('filter_type failure');
      },
    }) as Record<string, unknown>;
    throwingFilterType.filter_value = 'eu-quarter';
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', throwingFilterType),
      { filter_value: 'eu-quarter' },
    );

    const throwingSearchValue: Record<string, unknown> = {
      filter_type: 'search',
    };
    Object.defineProperty(throwingSearchValue, 'filter_value', {
      enumerable: true,
      get() {
        throw new Error('filter_value failure');
      },
    });
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', throwingSearchValue),
      { filter_type: 'search' },
    );

    let readCount = 0;
    const mutatingFilter: Record<string, unknown> = {
      filter_value: 'user@example.com',
    };
    Object.defineProperty(mutatingFilter, 'filter_type', {
      enumerable: true,
      get() {
        readCount += 1;
        return readCount === 1 ? 'search' : 'corridor';
      },
    });
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', mutatingFilter),
      { filter_type: 'search', filter_value: 'active' },
    );
    assert.equal(readCount, 1);

    const throwingOwnKeys = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('ownKeys failure');
        },
      },
    ) as Record<string, unknown>;
    assert.deepEqual(sanitizeAnalyticsParams('tab_switch', throwingOwnKeys), {});
  });

  it('map_filter_change search filter handles NaN, Infinity, objects, whitespace, zero, and PII safely', () => {
    for (const emptyLike of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, {}, '   ', 'CLEARED']) {
      assert.deepEqual(
        sanitizeAnalyticsParams('map_filter_change', {
          filter_type: 'search',
          filter_value: emptyLike,
        }),
        { filter_type: 'search', filter_value: 'cleared' },
      );
    }

    for (const activeLike of [0, 'user@example.com', 'user%2540example.com', 'louise']) {
      assert.deepEqual(
        sanitizeAnalyticsParams('map_filter_change', {
          filter_type: 'SEARCH',
          filter_value: activeLike,
        }),
        { filter_type: 'search', filter_value: 'active' },
      );
    }
  });

  it('trackEvent and setAnalyticsContext swallow throwing getters while preserving safe sibling fields', () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const trackCalls: Array<[string, Record<string, string>]> = [];
    const ctxCalls: Array<Record<string, string>> = [];

    (globalThis as Record<string, unknown>).window = {
      ndTrack: (name: string, params: Record<string, string>) => {
        trackCalls.push([name, params]);
      },
      ndSetContext: (ctx: Record<string, string>) => {
        ctxCalls.push(ctx);
      },
    };

    try {
      const badParams = Object.defineProperty({}, 'station_id', {
        enumerable: true,
        get() {
          throw new Error('track param boom');
        },
      }) as { station_id: string };
      assert.doesNotThrow(() => trackEvent('station_open', badParams));
      assert.equal(trackCalls.length, 1);
      assert.deepEqual(trackCalls[0], ['station_open', {}]);

      const badContext = { ui_theme: 'dark' } as Record<string, unknown>;
      Object.defineProperty(badContext, 'ui_lang', {
        enumerable: true,
        get() {
          throw new Error('context boom');
        },
      });
      assert.doesNotThrow(() => setAnalyticsContext(badContext));
      assert.deepEqual(ctxCalls, [{ ui_theme: 'dark' }]);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
    }
  });
});

describe('[BFBS-HARDEN-R45] chartAxis.ts fail-closed edge hardening', () => {
  it('formatAxisTick handles NaN, Infinity, -0, rollovers, sub-unit rounding, and extreme values', () => {
    assert.equal(formatAxisTick(Number.NaN), '0');
    assert.equal(formatAxisTick(Number.POSITIVE_INFINITY), '0');
    assert.equal(formatAxisTick(Number.NEGATIVE_INFINITY), '0');
    assert.equal(formatAxisTick(-0), '0');
    assert.equal(formatAxisTick('-0'), '0');
    assert.equal(formatAxisTick('  -0.0  '), '0');
    assert.equal(formatAxisTick(0.4), '0');
    assert.equal(formatAxisTick(-0.4), '0');
    assert.equal(formatAxisTick(Number.MIN_VALUE), '0');
    assert.equal(formatAxisTick(999.4), '999');
    assert.equal(formatAxisTick(999.5), '1k');
    assert.equal(formatAxisTick(-999.5), '-1k');
    assert.equal(formatAxisTick(999_999), '1M');
    assert.equal(formatAxisTick(999_999_999.5), '1B');
    assert.equal(formatAxisTick(999_999_999_999.5), '1T');
    assert.equal(formatAxisTick(9.995e14), '1e+15');
    assert.equal(formatAxisTick(Number.MAX_VALUE), '1.8e+308');
    assert.equal(formatAxisTick(-Number.MAX_VALUE), '-1.8e+308');
    assert.equal(formatAxisTick('   '), '0');
    assert.equal(formatAxisTick(Symbol('tick')), '0');
  });

  it('formatPercentAxisTick formats fallback min consistently, handles zero-span bounds, and survives throwing getters', () => {
    assert.equal(formatPercentAxisTick(Number.NaN, { min: 12.345, max: 99 }), '12.3%');
    assert.equal(formatPercentAxisTick(null, { min: 12.345, max: 99 }), '12.3%');
    assert.equal(formatPercentAxisTick(Number.POSITIVE_INFINITY, { min: 12.345, max: 99 }), '12.3%');
    assert.equal(formatPercentAxisTick(Number.NaN, { min: -0, max: -0 }), '0%');
    assert.equal(formatPercentAxisTick(50, { min: 40, max: 40 }), '40%');
    assert.equal(formatPercentAxisTick(-10, { min: 40, max: 40 }), '40%');
    assert.equal(formatPercentAxisTick(Number.NaN, { min: 1e308, max: 1e308 }), '1e+308%');
    assert.equal(formatPercentAxisTick(-0.04, { min: -1, max: 1 }), '0%');

    const throwingOpts = {} as { min?: number; max?: number };
    Object.defineProperty(throwingOpts, 'min', {
      enumerable: true,
      get() {
        throw new Error('min boom');
      },
    });
    Object.defineProperty(throwingOpts, 'max', {
      enumerable: true,
      get() {
        throw new Error('max boom');
      },
    });
    assert.equal(formatPercentAxisTick(42.36, throwingOpts), '42.4%');
    assert.equal(formatPercentAxisTick(150, throwingOpts), '100%');
    assert.equal(formatPercentAxisTick(-5, throwingOpts), '0%');
  });

  it('niceAxisMax guarantees finite ceiling >= input across non-finite, subnormal, power-of-10, and huge values', () => {
    assert.equal(niceAxisMax(Number.NaN), 10);
    assert.equal(niceAxisMax(Number.POSITIVE_INFINITY), 10);
    assert.equal(niceAxisMax(Number.NEGATIVE_INFINITY), 10);
    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(-0), 10);
    assert.equal(niceAxisMax(-25), 10);
    assert.equal(niceAxisMax(Number.MIN_VALUE), Number.MIN_VALUE);
    assert.equal(niceAxisMax(1.0000000000000002), 2);
    assert.equal(niceAxisMax(2.5), 2.5);
    assert.equal(niceAxisMax(Number.MAX_VALUE), Number.MAX_VALUE);

    for (let k = -308; k <= 308; k++) {
      const value = Number(`1e${k}`);
      const ceiling = niceAxisMax(value);
      assert.ok(Number.isFinite(ceiling), `Expected finite ceiling for 1e${k}`);
      assert.ok(ceiling >= value, `Expected ceiling >= 1e${k}, got ${ceiling}`);
    }
  });

  it('computeSafeAxisUpperBound handles empty, sparse, single-point, zero-span, duplicate, overflow, and throwing options', () => {
    assert.equal(computeSafeAxisUpperBound([]), 10);
    assert.equal(computeSafeAxisUpperBound(null as unknown as readonly unknown[]), 10);
    assert.equal(computeSafeAxisUpperBound(new Array<number>(4)), 10);
    assert.equal(computeSafeAxisUpperBound([0]), 10);
    assert.equal(computeSafeAxisUpperBound([-5]), 10);
    assert.equal(computeSafeAxisUpperBound([Number.NaN]), 10);
    assert.equal(computeSafeAxisUpperBound([8]), 10);
    assert.equal(computeSafeAxisUpperBound([100]), 200);
    assert.equal(computeSafeAxisUpperBound([5, 5, 5], { minMax: 20, headroomRatio: 0 }), 20);
    assert.equal(
      computeSafeAxisUpperBound([Number.NaN, Number.POSITIVE_INFINITY, 100, 100, -50]),
      200,
    );
    assert.equal(
      computeSafeAxisUpperBound([Number.MAX_VALUE], { headroomRatio: 0.15 }),
      Number.MAX_VALUE,
    );
    assert.equal(
      computeSafeAxisUpperBound([1e307], { headroomRatio: 100 }),
      1e307,
    );

    const throwingOpts = {} as { minMax?: number; headroomRatio?: number };
    Object.defineProperty(throwingOpts, 'minMax', {
      enumerable: true,
      get() {
        throw new Error('minMax boom');
      },
    });
    Object.defineProperty(throwingOpts, 'headroomRatio', {
      enumerable: true,
      get() {
        throw new Error('headroom boom');
      },
    });
    assert.equal(computeSafeAxisUpperBound([100], throwingOpts), 200);
  });
});
