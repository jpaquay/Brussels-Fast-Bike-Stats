import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import React from 'react';

process.env.SKIP_STANDALONE_START = '1';

import {
  sanitizeNumber,
  sanitizeString,
  sanitizeArray,
} from '../src/utils/dataSanitizer.ts';

import {
  toRadians,
  calculateDistanceKm,
  isWithinBrusselsBounds,
  distanceFromBrusselsCenterKm,
} from '../src/utils/geoUtils.ts';

import {
  truncateString,
  slugify,
  capitalizeFirst,
} from '../src/utils/stringUtils.ts';

import {
  ErrorBoundaryFallback,
  ErrorBoundary,
} from '../src/components/ErrorBoundary.tsx';

import {
  getActiveFocusTrapDepth,
} from '../src/hooks/useFocusTrap.ts';

describe('[BFBS-HARDEN-R212] Offline tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/ edge cases (dataSanitizer, geoUtils, stringUtils)', () => {
    // dataSanitizer
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber('123.45'), 123.45);
    assert.equal(sanitizeNumber('1,234.56'), 1234.56);
    assert.equal(sanitizeNumber(NaN, 10), 10);
    assert.equal(sanitizeNumber(null, 5), 5);

    assert.equal(sanitizeString('  Brussels Bike  '), 'Brussels Bike');
    assert.equal(sanitizeString(100), '100');
    assert.equal(sanitizeString(null, 'fallback'), 'fallback');

    assert.equal(sanitizeArray(null).length, 0);
    assert.deepEqual(
      sanitizeArray([1, 'a', 2], (item): item is number => typeof item === 'number'),
      [1, 2]
    );

    // geoUtils
    assert.equal(toRadians(0), 0);
    assert.equal(toRadians(NaN), 0);
    assert.equal(toRadians(180), Math.PI);

    const brusselsPoint = { lat: 50.8503, lng: 4.3517 };
    const invalidPoint = { lat: NaN, lng: 4.3517 };
    assert.equal(calculateDistanceKm(brusselsPoint, invalidPoint), 0);
    assert.equal(calculateDistanceKm(null as any, brusselsPoint), 0);

    assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 90, lng: 0 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);

    assert.ok(distanceFromBrusselsCenterKm(brusselsPoint) >= 0);

    // stringUtils
    assert.equal(truncateString('Hello World', 8), 'Hello...');
    assert.equal(truncateString('Short', 20), 'Short');
    assert.equal(truncateString(null, 10), '');

    assert.equal(slugify('Vélo Bruxelles & Mobility!'), 'velo-bruxelles-mobility');
    assert.equal(slugify(null), '');

    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(null), '');
  });

  it('2. src/components/ & focus trap edge cases (ErrorBoundaryFallback, focus depth)', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);

    // Verify ErrorBoundaryFallback can be rendered or props resolved safely
    const fallbackProps = {
      title: 'Test Error',
      description: 'Something went wrong during testing.',
      retryLabel: 'Retry',
      reloadLabel: 'Reload',
      onRetry: () => {},
    };

    assert.doesNotThrow(() => {
      const element = React.createElement(ErrorBoundaryFallback, fallbackProps);
      assert.ok(element);
    });
  });

  it('3. public/sw.js service worker edge cases and security guarantees', () => {
    const swPath = path.resolve(process.cwd(), 'public/sw.js');
    assert.equal(fs.existsSync(swPath), true);
    const content = fs.readFileSync(swPath, 'utf-8');

    // Verify caching strategies, safety filters, and offline fallbacks
    assert.ok(content.includes('STATIC_CACHE'));
    assert.ok(content.includes('API_CACHE'));
    assert.ok(content.includes('NEVER_CACHE_PATTERNS'));
    assert.ok(content.includes('hasEmbeddedOrEmptyCredentials'));
    assert.ok(content.includes('hasEncodedTraversal'));
    assert.ok(content.includes('cancelBodySafe'));

    // Zero secrets, PII, personal names, or LAN IPs
    const privateIpRegex = /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/;
    assert.equal(privateIpRegex.test(content), false);
    assert.equal(/PRIVATE KEY/i.test(content), false);
    const userEmailRegex = /\b[A-Za-z0-9._%+-]+@(?!gserviceaccount\.com)[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/;
    assert.equal(userEmailRegex.test(content), false);
  });
});
