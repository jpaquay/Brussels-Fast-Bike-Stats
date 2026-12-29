import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildChatPayloadMessages,
  formatSafeMapUrlsSection,
  isSafeGeneratedImageUrl,
  isSafeMarkdownHref,
  isSafeMarkdownImageSrc,
  safeParseJson,
} from '../src/components/GracqChatDrawer';

describe('GracqChatDrawer resilience & safe fallback helpers', () => {
  it('validates generated image URLs strictly against safe image data URIs and local /images/ paths', () => {
    assert.equal(isSafeGeneratedImageUrl('data:image/png;base64,iVBORw0KGgo='), true);
    assert.equal(isSafeGeneratedImageUrl('data:image/webp;base64,UklGRg=='), true);
    assert.equal(isSafeGeneratedImageUrl('/images/counter.png'), true);

    assert.equal(isSafeGeneratedImageUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
    assert.equal(isSafeGeneratedImageUrl('data:text/html;base64,PHNjcmlwdD4='), false);
    assert.equal(isSafeGeneratedImageUrl('javascript:alert(1)'), false);
    assert.equal(isSafeGeneratedImageUrl('//evil.example/a.png'), false);
    assert.equal(isSafeGeneratedImageUrl('https://evil.example/a.png'), false);
    assert.equal(isSafeGeneratedImageUrl(null), false);
    assert.equal(isSafeGeneratedImageUrl(''), false);
  });

  it('validates markdown href and image src helpers', () => {
    assert.equal(isSafeMarkdownHref('https://fb.netdev.be'), true);
    assert.equal(isSafeMarkdownHref('mailto:info@example.org'), true);
    assert.equal(isSafeMarkdownHref('javascript:alert(1)'), false);
    assert.equal(isSafeMarkdownHref('data:text/html,hi'), false);
    assert.equal(isSafeMarkdownImageSrc('/images/brussels.webp'), true);
    assert.equal(isSafeMarkdownImageSrc('//evil.example/x.webp'), false);
  });

  it('parses JSON object responses safely and returns null for HTML, empty, or array bodies', async () => {
    const okJson = new Response(JSON.stringify({ text: 'hello' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    assert.deepEqual(await safeParseJson(okJson), { text: 'hello' });

    const html502 = new Response('<html><body>502 Bad Gateway</body></html>', {
      status: 502,
      headers: { 'content-type': 'text/html' },
    });
    assert.equal(await safeParseJson(html502), null);

    const empty = new Response('', { status: 500 });
    assert.equal(await safeParseJson(empty), null);

    const arrayBody = new Response(JSON.stringify([1, 2, 3]), { status: 200 });
    assert.equal(await safeParseJson(arrayBody), null);
  });

  it('strips base64 image messages and error messages when building /api/chat payload and clamps history', () => {
    const messages = [
      { role: 'user' as const, text: 'turn 1' },
      { role: 'model' as const, text: 'data:image/png;base64,' + 'A'.repeat(40_000), type: 'image' as const },
      { role: 'model' as const, text: 'temporary error', isError: true },
      { role: 'user' as const, text: 'turn 2' },
      { role: 'model' as const, text: 'reply 2' },
      { role: 'user' as const, text: 'turn 3' },
      { role: 'model' as const, text: 'reply 3' },
      { role: 'user' as const, text: 'turn 4' },
    ];

    const payload = buildChatPayloadMessages(messages, 'latest');
    assert.equal(payload.length, 6);
    assert.equal(payload.some((m) => m.text.startsWith('data:image')), false);
    assert.equal(payload.some((m) => m.text === 'temporary error'), false);
    assert.equal(payload[payload.length - 1].text, 'latest');
  });

  it('formats map grounding URLs safely, rejecting non-arrays and unsafe schemes', () => {
    assert.equal(formatSafeMapUrlsSection(null, 'Sources:'), '');
    assert.equal(formatSafeMapUrlsSection('https://example.com', 'Sources:'), '');
    assert.equal(formatSafeMapUrlsSection(['javascript:alert(1)', 'data:text/html,x'], 'Sources:'), '');
    const formatted = formatSafeMapUrlsSection(
      ['https://maps.google.com/?q=Brussels', 'javascript:alert(1)', 42, '  https://data.mobility.brussels  '],
      'Sources:'
    );
    assert.equal(
      formatted,
      '\n\n**Sources:**\n- https://maps.google.com/?q=Brussels\n- https://data.mobility.brussels'
    );
  });
});
