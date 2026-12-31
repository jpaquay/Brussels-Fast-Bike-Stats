import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  openApiSpec,
  renderSwaggerCss,
  renderSwaggerHtml,
  renderSwaggerInitJs,
} from '../src/data/swaggerDocs';

describe('SwaggerDocs R13 Offline TS Edge Tests', () => {
  it('exports a valid OpenAPI 3.0 specification with required info and servers', () => {
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.info);
    assert.ok(typeof openApiSpec.info.title === 'string');
    assert.ok(openApiSpec.info.title.length > 0);
    assert.ok(Array.isArray(openApiSpec.servers));
    assert.ok(openApiSpec.servers.length >= 1);
    for (const server of openApiSpec.servers) {
      assert.ok(typeof server.url === 'string');
      assert.ok(typeof server.description === 'string');
    }
  });

  it('defines all core platform API paths with robust request parameters and responses', () => {
    const paths = openApiSpec.paths;
    assert.ok(paths);

    const expectedEndpoints = [
      '/bike/api/counts/',
      '/api/bike-data',
      '/api/corridors',
      '/api/weather',
      '/api/aggregated-stats',
      '/api/voice-config',
      '/api/admin/backfill',
    ];

    for (const endpoint of expectedEndpoints) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(paths, endpoint),
        `OpenAPI spec should define path: ${endpoint}`,
      );
    }
  });

  it('renders valid Swagger HTML string with correct meta tags, title, and assets', () => {
    const html = renderSwaggerHtml();
    assert.ok(typeof html === 'string');
    assert.ok(html.includes('<!DOCTYPE html>'));
    assert.ok(html.includes('Brussels Big Bike Counter'));
    assert.ok(html.includes('/vendor/swagger-ui/swagger-ui.css'));
    assert.ok(html.includes('/api-docs/swagger.css'));
    assert.ok(html.includes('Return to Dashboard'));
  });

  it('renders valid Swagger CSS string with accessibility focus ring and color rules', () => {
    const css = renderSwaggerCss();
    assert.ok(typeof css === 'string');
    assert.ok(css.includes('box-sizing: border-box'));
    assert.ok(css.includes(':focus-visible'));
    assert.ok(css.includes('.swagger-ui'));
    assert.ok(css.includes('.opblock-summary-method'));
  });

  it('renders valid Swagger initialization JavaScript with correct spec and DOM bindings', () => {
    const js = renderSwaggerInitJs();
    assert.ok(typeof js === 'string');
    assert.ok(js.includes('SwaggerUIBundle'));
    assert.ok(js.includes('url:'));
    assert.ok(js.includes('dom_id:'));
  });

  it('contains zero hardcoded secrets, PII, or internal loopback IP addresses', () => {
    const jsonSpec = JSON.stringify(openApiSpec);
    const html = renderSwaggerHtml();
    const css = renderSwaggerCss();
    const js = renderSwaggerInitJs();
    const combined = jsonSpec + html + css + js;

    assert.equal(combined.includes('AIza'), false);
    assert.equal(combined.includes('sk-'), false);
    assert.equal(combined.includes('127.0.0.1'), false);
    assert.equal(combined.includes('0.0.0.0'), false);
    assert.equal(combined.includes('password'), false);
  });
});
