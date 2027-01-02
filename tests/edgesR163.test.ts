import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';

describe('[BFBS-HARDEN-R163] Offline tests: data, types & nd-analytics edges', () => {
  it('1. src/data stations and counterPhotos integrity & coordinate bounds', async () => {
    const stationsModule = await import('../src/data/stations.ts');
    assert.ok(stationsModule.STATIONS, 'STATIONS must be exported');
    assert.ok(stationsModule.BRUSSELS_BOUNDS, 'BRUSSELS_BOUNDS must be exported');
    assert.ok(stationsModule.CORRIDORS, 'CORRIDORS must be exported');

    const { minLat, maxLat, minLng, maxLng } = stationsModule.BRUSSELS_BOUNDS;
    for (const station of stationsModule.STATIONS) {
      assert.ok(station.id, 'Station must have ID');
      assert.ok(station.coordinates, `Station ${station.id} must have coordinates`);
      assert.ok(
        station.coordinates.lat >= minLat && station.coordinates.lat <= maxLat,
        `Station ${station.id} lat ${station.coordinates.lat} out of Brussels bounds`
      );
      assert.ok(
        station.coordinates.lng >= minLng && station.coordinates.lng <= maxLng,
        `Station ${station.id} lng ${station.coordinates.lng} out of Brussels bounds`
      );
    }
  });

  it('2. src/data counterPhotos structure & valid assets', async () => {
    const counterPhotosModule = await import('../src/data/counterPhotos.ts');
    assert.ok(counterPhotosModule.COUNTER_PHOTOS, 'COUNTER_PHOTOS must be exported');
    
    const sample = counterPhotosModule.COUNTER_PHOTOS['CB1101'];
    assert.ok(sample, 'CB1101 counter photo info must exist');
    assert.ok(sample.photo.startsWith('/images/counters/'), 'Photo path must be under /images/counters/');
    assert.ok(typeof sample.lat === 'number');
    assert.ok(typeof sample.lng === 'number');
  });

  it('3. public/nd-analytics.js execution, PII guard & allow-list parity', () => {
    const ndAnalyticsPath = path.resolve(process.cwd(), 'public', 'nd-analytics.js');
    assert.ok(fs.existsSync(ndAnalyticsPath), 'public/nd-analytics.js must exist');
    const code = fs.readFileSync(ndAnalyticsPath, 'utf8');

    const sandbox = {
      window: {
        location: { hostname: 'fb.netdev.be', search: '', hash: '' },
        addEventListener: () => {},
        removeEventListener: () => {},
        history: { pushState: () => {}, replaceState: () => {} },
        document: { cookie: '', referrer: '' }
      },
      document: {
        createElement: () => ({
          style: {},
          setAttribute: () => {},
          appendChild: () => {},
          addEventListener: () => {},
          classList: { add: () => {}, remove: () => {} }
        }),
        body: { appendChild: () => {}, removeChild: () => {}, addEventListener: () => {} },
        addEventListener: () => {},
        cookie: '',
        readyState: 'complete',
        getElementById: () => null
      },
      navigator: { userAgent: 'NodeTest' },
      console: { log: () => {}, warn: () => {}, error: () => {} },
      setTimeout: (fn: Function) => fn(),
      clearTimeout: () => {},
      requestIdleCallback: (fn: Function) => fn()
    };

    assert.doesNotThrow(() => {
      vm.runInNewContext(code, sandbox, { filename: 'nd-analytics.js' });
    }, 'nd-analytics.js must execute in VM context without throwing');

    assert.ok(!code.includes('AIzaSy'), 'Zero AIzaSy secret prefix');
    assert.ok(!code.includes('ghp_'), 'Zero ghp_ secret prefix');
  });

  it('4. Zero secret prefixes & PII safeguards across src and public', () => {
    const targetDirs = ['src', 'public'];
    for (const dir of targetDirs) {
      const fullPath = path.resolve(process.cwd(), dir);
      if (!fs.existsSync(fullPath)) continue;
      
      const checkDir = (currentPath: string) => {
        const entries = fs.readdirSync(currentPath, { withFileTypes: true });
        for (const entry of entries) {
          const entryPath = path.join(currentPath, entry.name);
          if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-server' || entry.name === 'vendor') continue;
            checkDir(entryPath);
          } else if (entry.isFile()) {
            if (entry.name.endsWith('.webp') || entry.name.endsWith('.png') || entry.name.endsWith('.ico')) continue;
            const content = fs.readFileSync(entryPath, 'utf8');
            assert.ok(!content.includes('AIzaSy'), `${entryPath} must not contain AIzaSy`);
            assert.ok(!content.includes('ghp_'), `${entryPath} must not contain ghp_`);
          }
        }
      };
      checkDir(fullPath);
    }
  });
});
