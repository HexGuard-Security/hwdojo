import { describe, expect, it } from 'vitest';
import { isPathFree, jsonLd } from './seo.ts';

describe('jsonLd', () => {
  it("escapes '<', so text can't close the script element, and still parses to the same text", () => {
    const teaches = ['Read </script><script>alert(1)</script> as text', 'Compare a < b'];
    const json = jsonLd({ '@type': 'LearningResource', teaches });
    expect(json).not.toContain('<');
    expect(JSON.parse(json)).toEqual({ '@context': 'https://schema.org', '@type': 'LearningResource', teaches });
  });
});

describe('isPathFree', () => {
  const base = { slug: 'example', title: 'Example', minutes: 5, status: 'published', optional: false, url: '/example' } as const;
  const lesson = { ...base, kind: 'lesson' } as const;
  const lab = { ...base, kind: 'lab', access: 'free' } as const;

  it('counts Lessons as free without an access field', () => {
    expect(isPathFree([lesson])).toBe(true);
  });

  it('counts a Path with only free Labs as free', () => {
    expect(isPathFree([lab, { ...lab, optional: true }])).toBe(true);
  });

  it.each([false, true])('returns false for a paid Lab with optional set to %s', (optional) => {
    expect(isPathFree([lesson, lab, { ...lab, access: 'paid', optional }])).toBe(false);
  });
});
