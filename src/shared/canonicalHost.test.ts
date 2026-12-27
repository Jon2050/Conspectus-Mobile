import { describe, expect, it } from 'vitest';

import { resolveCanonicalAppUrl } from './canonicalHost';

describe('resolveCanonicalAppUrl', () => {
  it('drops www and keeps the path, query and shortcut parameters', () => {
    expect(resolveCanonicalAppUrl('https://www.jon2050.de/conspectus/?a=1#/add?mode=receipt')).toBe(
      'https://jon2050.de/conspectus/?a=1#/add?mode=receipt',
    );
  });

  it.each(['https://jon2050.de/conspectus/', 'http://localhost:5173/'])('keeps %s', (url) => {
    expect(resolveCanonicalAppUrl(url)).toBeNull();
  });
});
