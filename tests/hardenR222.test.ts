import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { STATIONS, getStationById, findNearestStations, getStationBounds } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec, renderSwaggerCss, renderSwaggerHtml, renderSwaggerInitJs } from '../src/data/swaggerDocs';

process.env.SKIP_STANDALONE_START = '1';

describe('[BFBS-HARDEN-R222] Offline tests: data, hooks & server edge cases', () => {
  it('1. src/data stations and photos edge cases', () => {
    assert.ok(STATIONS.length >= 18);
    assert.ok(Object.keys(COUNTER_PHOTOS).length >= 18);

    const station = getStationById('CB1101');
    assert.ok(station);
    assert.equal(station?.id, 'CB1101');

    assert.equal(getStationById('INVALID'), undefined);
    assert.equal(getStationById('__proto__'), undefined);

    const nearest = findNearestStations({ lat: 50.8467, lng: 4.3685 }, STATIONS, 5);
    assert.ok(nearest.length > 0);

    const bounds = getStationBounds();
    assert.ok(bounds.minLat < bounds.maxLat);
  });

  it('2. src/data swaggerDocs edge cases', () => {
    assert.ok(openApiSpec);
    assert.equal(openApiSpec.info.title, 'Brussels Mobility Bike Counts & BBBC Platform API');
    assert.ok(renderSwaggerCss().includes('swagger-ui'));
    assert.ok(renderSwaggerHtml().includes('html'));
    assert.ok(renderSwaggerInitJs().includes('SwaggerUIBundle'));
  });

  it('3. server edge cases: upstream timeout, body cancellation & helpers', async () => {
    const { isUpstreamTimeoutError, cancelResponseBodySafe } = await import('../server');
    assert.equal(isUpstreamTimeoutError({ name: 'TimeoutError' }), true);
    assert.equal(isUpstreamTimeoutError({ name: 'AbortError' }), true);
    assert.equal(isUpstreamTimeoutError({ name: 'TypeError' }), false);
    assert.equal(isUpstreamTimeoutError(null), false);

    // cancelResponseBodySafe with null / mock stream
    cancelResponseBodySafe(null);
    cancelResponseBodySafe({ body: { cancel: () => Promise.resolve() } });
    assert.ok(true);
  });
});
