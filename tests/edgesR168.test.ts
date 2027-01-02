import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { STATIONS, CORRIDORS, getStationsByCorridor, isValidCounterId } from '../src/data/stations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { openApiSpec } from '../src/data/swaggerDocs.ts';
import { formatAxisTick } from '../src/services/chartAxis.ts';
import { computeCorridorIntelligence } from '../src/services/corridorIntelligence.ts';
import { sanitizeHistoryRecords } from '../src/services/historyStorage.ts';

describe('[BFBS-HARDEN-R168] Offline tests: data, pages & services edge cases', () => {
  it('1. Data modules sorting, filtering and structural integrity', () => {
    assert.ok(Array.isArray(STATIONS) && STATIONS.length >= 18);
    assert.ok(Array.isArray(CORRIDORS) && CORRIDORS.length >= 5);

    const corridorStations = getStationsByCorridor(CORRIDORS[0]);
    assert.ok(Array.isArray(corridorStations));

    assert.equal(isValidCounterId(STATIONS[0].id), true);
    assert.equal(isValidCounterId('INVALID_ID_9999'), false);
    assert.equal(isValidCounterId(null as any), false);
  });

  it('2. Counter photos and Swagger OpenAPI metadata inspection', () => {
    assert.ok(COUNTER_PHOTOS && typeof COUNTER_PHOTOS === 'object');
    const firstStationId = STATIONS[0].id;
    const photoInfo = COUNTER_PHOTOS[firstStationId];
    assert.ok(photoInfo && typeof photoInfo.photo === 'string');

    assert.ok(openApiSpec && typeof openApiSpec === 'object');
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.paths && typeof openApiSpec.paths === 'object');
  });

  it('3. Services error/empty states & numerical formatting edge cases', () => {
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(-0), '0');
    assert.equal(formatAxisTick(1234.56), '1.2k');
    assert.equal(formatAxisTick(NaN), '0');
    assert.equal(formatAxisTick(Infinity), '0');

    const emptyReport = computeCorridorIntelligence({});
    assert.ok(emptyReport);
    assert.ok(Array.isArray(emptyReport.corridors));

    const sanitizedHistory = sanitizeHistoryRecords(null, 'CB1101');
    assert.deepEqual(sanitizedHistory, {});
  });

  it('4. Security invariants: zero hardcoded secrets or LAN IPs in src/data', () => {
    const dataDir = path.resolve(process.cwd(), 'src/data');
    if (fs.existsSync(dataDir)) {
      for (const entry of fs.readdirSync(dataDir)) {
        const p = path.join(dataDir, entry);
        if (fs.statSync(p).isFile()) {
          const content = fs.readFileSync(p, 'utf8');
          assert.equal(content.includes('AIzaSy'), false, `${p} contains AIzaSy`);
          assert.equal(content.includes('ghp_'), false, `${p} contains ghp_`);
          assert.equal(content.includes('192.168.'), false, `${p} contains LAN IP`);
        }
      }
    }
  });
});
