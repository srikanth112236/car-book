// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { sanitizeCampaignHtml } from './sanitize-html';

describe('sanitizeCampaignHtml', () => {
  it('renders script injection inert', () => {
    const dirty =
      '<div onclick="alert(1)">Hello<script>alert(2)</script>' +
      '<img src="x" onerror="alert(3)"><a href="javascript:alert(4)">click</a></div>';

    const clean = sanitizeCampaignHtml(dirty);

    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/onerror/i);
    expect(clean).not.toMatch(/onclick/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).toContain('Hello');
  });

  it('strips embedded frames, forms and style blocks', () => {
    const clean = sanitizeCampaignHtml(
      '<style>body{display:none}</style><iframe src="https://evil.test"></iframe>' +
        '<form action="/steal"><input name="card"></form><p>Offer</p>',
    );

    expect(clean).not.toMatch(/<style/i);
    expect(clean).not.toMatch(/<iframe/i);
    expect(clean).not.toMatch(/<form/i);
    expect(clean).not.toMatch(/<input/i);
    expect(clean).toContain('<p>Offer</p>');
  });

  it('keeps ordinary campaign markup and links', () => {
    const html =
      '<h1>Monsoon sale</h1><p><strong>20% off</strong> with code ' +
      '<span style="color:#0f766e">RAIN20</span>. <a href="https://example.com/book">Book now</a></p>';

    const clean = sanitizeCampaignHtml(html);

    expect(clean).toContain('<h1>Monsoon sale</h1>');
    expect(clean).toContain('<strong>20% off</strong>');
    expect(clean).toContain('href="https://example.com/book"');
    expect(clean).toContain('style="color:#0f766e"');
  });

  it('handles empty input', () => {
    expect(sanitizeCampaignHtml('')).toBe('');
  });
});
