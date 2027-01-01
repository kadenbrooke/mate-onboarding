import { describe, expect, it } from 'vitest';
import { safeBusinessName, safeColor, safeText } from './untrusted';

describe('scraped values', () => {
  it.each(['red', '#fff', '#1f6feb;background:url(//x)', 'url(x)', 7])('drops the color %s', raw => expect(safeColor(raw)).toBeNull());

  it('strips direction tricks and the no-name stand-in', () => {
    expect(safeBusinessName('Acme\u202E Roofing')).toBe('Acme Roofing');
    expect(safeBusinessName('this business')).toBeNull();
    expect(safeText('a\u0000b\u200B')).toBe('a b');
    expect(safeText('x'.repeat(5000))).toHaveLength(640);
  });
});
