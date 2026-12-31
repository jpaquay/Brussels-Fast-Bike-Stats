import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { COUNTER_PHOTOS, type CounterPhotoInfo } from '../src/data/counterPhotos';

describe('counterPhotos R22: Asset Physical Verification & Metadata Robustness', () => {
  it('verifies that every counter photo asset exists physically on disk', () => {
    const entries = Object.entries(COUNTER_PHOTOS);
    assert.ok(entries.length > 0, 'COUNTER_PHOTOS must not be empty');

    const projectRoot = process.cwd();
    for (const [id, info] of entries) {
      assert.ok(info.photo, `Counter ${id} must have photo path`);
      const cleanRelativePath = info.photo.startsWith('/') ? info.photo.slice(1) : info.photo;
      const fullPath = path.join(projectRoot, 'public', cleanRelativePath);
      
      const fileExists = fs.existsSync(fullPath);
      assert.equal(
        fileExists,
        true,
        `Physical image file must exist for counter ${id} at path: ${fullPath} (referenced: ${info.photo})`
      );

      const stats = fs.statSync(fullPath);
      assert.ok(stats.isFile(), `Path ${fullPath} must be a regular file`);
      assert.ok(stats.size > 1000, `Image file ${fullPath} must be non-trivial in size (>1KB)`);
    }
  });

  it('ensures zero duplicate photo paths across all counter entries', () => {
    const photoPaths = new Map<string, string[]>();
    for (const [id, info] of Object.entries(COUNTER_PHOTOS)) {
      const existing = photoPaths.get(info.photo) || [];
      existing.push(id);
      photoPaths.set(info.photo, existing);
    }

    for (const [photo, ids] of photoPaths.entries()) {
      assert.equal(
        ids.length,
        1,
        `Photo path ${photo} is shared by multiple counters: ${ids.join(', ')} (each counter should have a unique photograph)`
      );
    }
  });

  it('validates realistic cycling speed averages (10 km/h to 30 km/h)', () => {
    for (const [id, info] of Object.entries(COUNTER_PHOTOS)) {
      const match = info.speedAvg.match(/^(\d+(\.\d+)?)\s*km\/h$/);
      assert.ok(match, `Counter ${id} speedAvg "${info.speedAvg}" must match speed format`);
      const speedVal = parseFloat(match[1]);
      assert.ok(
        speedVal >= 10.0 && speedVal <= 30.0,
        `Counter ${id} average speed ${speedVal} km/h is outside realistic Brussels cycling range [10.0, 30.0]`
      );
    }
  });

  it('validates peak hour and peak day structure and bicycle counts', () => {
    for (const [id, info] of Object.entries(COUNTER_PHOTOS)) {
      // Peak hour format e.g. "540 bikes/h (08:30 AM)" or similar
      assert.ok(
        info.peakHour.includes('bikes/h') && /\d{2}:\d{2}/.test(info.peakHour),
        `Counter ${id} peakHour "${info.peakHour}" must include bikes/h and time formatting`
      );

      // Peak day format e.g. "4,890 bikes" or "3,150 bikes"
      assert.ok(
        info.peakDay.includes('bikes') && /\d/.test(info.peakDay),
        `Counter ${id} peakDay "${info.peakDay}" must include bikes count`
      );
    }
  });

  it('verifies district metadata and Brussels geographic distribution', () => {
    const districts = new Set<string>();
    for (const [id, info] of Object.entries(COUNTER_PHOTOS)) {
      assert.ok(info.district && info.district.trim().length > 0, `Counter ${id} district must not be empty`);
      districts.add(info.district);

      // Coordinates within Brussels Capital Region strict bounding box
      assert.ok(info.lat >= 50.76 && info.lat <= 50.93, `Counter ${id} lat ${info.lat} within Brussels box`);
      assert.ok(info.lng >= 4.28 && info.lng <= 4.46, `Counter ${id} lng ${info.lng} within Brussels box`);
    }
    assert.ok(districts.size >= 8, `Should cover multiple Brussels communes/districts, got ${districts.size}`);
  });
});
