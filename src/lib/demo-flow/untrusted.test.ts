import { describe, expect, it } from 'vitest';
import { safeBusinessName, safeColor, safeLogoUrl, safeText } from './untrusted';

describe('scraped values', () => {
  it.each([
    'javascript:alert(1)', 'data:image/svg+xml,<svg/>', 'http://a.com/x.png', 'https://10.0.0.1/x.png',
    'https://localhost/x.png', 'https://u:p@a.com/x.png', 'https://a.com:8443/x.png', 'nope', null,
  ])('drops the logo %s', raw => expect(safeLogoUrl(raw)).toBeNull());

  it('keeps a public https logo', () => expect(safeLogoUrl('https://a.com/x.png')).toBe('https://a.com/x.png'));

  it.each(['red', '#fff', '#1f6feb;background:url(//x)', 'url(x)', 7])('drops the color %s', raw => expect(safeColor(raw)).toBeNull());

  it('strips direction tricks and the no-name stand-in', () => {
    expect(safeBusinessName('Acme\u202E Roofing')).toBe('Acme Roofing');
    expect(safeBusinessName('this business')).toBeNull();
    expect(safeText('a\u0000b\u200B')).toBe('a b');
    expect(safeText('x'.repeat(5000))).toHaveLength(640);
  });
});
