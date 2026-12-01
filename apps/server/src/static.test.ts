import { describe, expect, it } from 'vitest';
import { cacheControlFor } from './static.ts';

describe('cacheControlFor', () => {
  it('caches hashed build assets forever', () => {
    expect(cacheControlFor('/_astro/index.Bx3k.css')).toBe('public, max-age=31536000, immutable');
  });

  it('makes pages revalidate', () => {
    expect(cacheControlFor('/')).toBe('no-cache');
    expect(cacheControlFor('/paths/getting-started')).toBe('no-cache');
  });
});
