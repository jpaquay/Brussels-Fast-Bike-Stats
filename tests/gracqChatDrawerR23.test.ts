import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  isSafeMarkdownHref,
  isSafeMarkdownImageSrc,
  isSafeGeneratedImageUrl,
  safeParseJson,
  buildChatPayloadMessages,
  formatSafeMapUrlsSection,
} from '../src/components/GracqChatDrawer';

describe('GracqChatDrawer R23 Offline Edge Tests', () => {
  it('isSafeMarkdownHref validates protocols, malformed URLs, and edge cases', () => {
    assert.strictEqual(isSafeMarkdownHref(undefined), false);
    assert.strictEqual(isSafeMarkdownHref(''), false);
    assert.strictEqual(isSafeMarkdownHref('   '), false);
    assert.strictEqual(isSafeMarkdownHref('https://example.com/path'), true);
    assert.strictEqual(isSafeMarkdownHref('http://example.com'), true);
    assert.strictEqual(isSafeMarkdownHref('mailto:user@example.com'), true);
    assert.strictEqual(isSafeMarkdownHref('ftp://example.com'), false);
    assert.strictEqual(isSafeMarkdownHref('javascript:alert(1)'), false);
    assert.strictEqual(isSafeMarkdownHref('data:text/html,<script>alert(1)</script>'), false);
    assert.strictEqual(isSafeMarkdownHref('/relative/path'), false);
    assert.strictEqual(isSafeMarkdownHref('https://[invalid-url'), false);
  });

  it('isSafeMarkdownImageSrc validates path prefixes', () => {
    assert.strictEqual(isSafeMarkdownImageSrc(undefined), false);
    assert.strictEqual(isSafeMarkdownImageSrc(''), false);
    assert.strictEqual(isSafeMarkdownImageSrc('/images/counter.webp'), true);
    assert.strictEqual(isSafeMarkdownImageSrc('  /images/map.png  '), true);
    assert.strictEqual(isSafeMarkdownImageSrc('//malicious.com/img.png'), false);
    assert.strictEqual(isSafeMarkdownImageSrc('https://example.com/img.png'), false);
    assert.strictEqual(isSafeMarkdownImageSrc('images/local.png'), false);
  });

  it('isSafeGeneratedImageUrl validates base64 data images and safe paths', () => {
    assert.strictEqual(isSafeGeneratedImageUrl(null), false);
    assert.strictEqual(isSafeGeneratedImageUrl(123), false);
    assert.strictEqual(isSafeGeneratedImageUrl('/images/valid.png'), true);
    assert.strictEqual(isSafeGeneratedImageUrl('data:image/png;base64,iVBORw0KGgo='), true);
    assert.strictEqual(isSafeGeneratedImageUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), true);
    assert.strictEqual(isSafeGeneratedImageUrl('data:image/webp;base64,UklGRho='), true);
    assert.strictEqual(isSafeGeneratedImageUrl('data:text/plain;base64,aGVsbG8='), false);
    assert.strictEqual(isSafeGeneratedImageUrl('data:image/png;base64,invalid!chars'), false);
  });

  it('safeParseJson parses valid JSON objects and rejects non-objects or bad text', async () => {
    const mockResOk = {
      text: async () => '  {"status": "ok", "count": 42}  ',
    } as unknown as Response;
    const parsed1 = await safeParseJson(mockResOk);
    assert.deepStrictEqual(parsed1, { status: 'ok', count: 42 });

    const mockResEmpty = {
      text: async () => '   \n ',
    } as unknown as Response;
    assert.strictEqual(await safeParseJson(mockResEmpty), null);

    const mockResArray = {
      text: async () => '[1, 2, 3]',
    } as unknown as Response;
    assert.strictEqual(await safeParseJson(mockResArray), null);

    const mockResInvalid = {
      text: async () => 'not-json',
    } as unknown as Response;
    assert.strictEqual(await safeParseJson(mockResInvalid), null);
  });

  it('buildChatPayloadMessages filters messages and respects MAX_CLIENT_HISTORY_TURNS', () => {
    const messages = [
      { role: 'user' as const, text: 'Hello', type: 'text' as const },
      { role: 'model' as const, text: '', type: 'text' as const },
      { role: 'user' as const, text: 'Check image', type: 'image' as const },
      { role: 'model' as const, text: 'Error response', type: 'text' as const, isError: true },
      { role: 'user' as const, text: 'Turn 1', type: 'text' as const },
      { role: 'model' as const, text: 'Reply 1', type: 'text' as const },
      { role: 'user' as const, text: 'Turn 2', type: 'text' as const },
      { role: 'model' as const, text: 'Reply 2', type: 'text' as const },
      { role: 'user' as const, text: 'Turn 3', type: 'text' as const },
      { role: 'model' as const, text: 'Reply 3', type: 'text' as const },
      { role: 'user' as const, text: 'Turn 4', type: 'text' as const },
      { role: 'model' as const, text: 'Reply 4', type: 'text' as const },
    ];

    const payload = buildChatPayloadMessages(messages, 'Next user prompt');
    assert.ok(payload.length <= 6);
    assert.strictEqual(payload[payload.length - 1].text, 'Next user prompt');
    assert.strictEqual(payload[payload.length - 1].role, 'user');
  });

  it('formatSafeMapUrlsSection formats safe URLs or returns empty string', () => {
    const urls = [
      'https://example.com/map1',
      'javascript:alert(1)',
      'http://example.com/map2',
      123,
    ];
    const formatted = formatSafeMapUrlsSection(urls, 'Map Sources');
    assert.strictEqual(
      formatted,
      '\n\n**Map Sources**\n- https://example.com/map1\n- http://example.com/map2'
    );

    assert.strictEqual(formatSafeMapUrlsSection('not-an-array', 'Heading'), '');
    assert.strictEqual(formatSafeMapUrlsSection(['javascript:bad'], 'Heading'), '');
  });
});
