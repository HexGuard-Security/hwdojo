import { describe, expect, it } from 'vitest';
import { CATEGORIES, categoryBySlug } from './forum-categories.ts';

describe('forum categories', () => {
  it('are the six in the design, in order, with unique slugs', () => {
    expect(CATEGORIES.map((c) => c.slug)).toEqual(['start-here', 'badges-and-villages', 'teardowns-and-projects', 'help', 'talks-and-write-ups', 'off-topic']);
    expect(CATEGORIES.map((c) => c.name)).toEqual(['Start here', 'Badges & villages', 'Teardowns & projects', 'Help', 'Talks & write-ups', 'Off topic']);
    for (const c of CATEGORIES) expect(c.blurb.length, c.slug).toBeGreaterThan(20);
  });

  it('are found by slug, and only by an exact one', () => {
    expect(categoryBySlug('help')?.name).toBe('Help');
    expect(categoryBySlug('Help')).toBeUndefined();
    expect(categoryBySlug('nope')).toBeUndefined();
  });
});
