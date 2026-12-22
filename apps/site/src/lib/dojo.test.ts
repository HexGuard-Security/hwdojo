import { describe, expect, it } from 'vitest';
import { dashboard, type DojoCatalog, type DojoItem, type DojoSnapshot } from './dojo.ts';

type Entry = DojoCatalog['paths'][number]['items'][number];
const path = (slug: string, items: Entry[]) => ({ slug, items, title: slug, url: '/paths/' + slug });
const lesson = (slug: string, minutes = 10): Entry => ({
  slug, title: slug, url: '/lessons/' + slug, minutes, kind: 'lesson', optional: false,
});
const lab = (slug: string, access: 'free' | 'paid' = 'free') => ({
  slug, title: slug, url: '/labs/' + slug, minutes: 15, kind: 'lab' as const, optional: false,
  access, benchUrl: '/labs/' + slug + '/bench',
});
const date = (day: number) => new Date(Date.UTC(2026, 0, day)).toISOString();
const progress = (slug: string, day: number, changes: Partial<DojoItem> = {}): DojoItem => ({
  kind: 'lab', path: '', slug, state: 'in-progress', updatedAt: date(day),
  completedAt: null, accessible: true, met: [], ...changes,
});
const snapshot = (items: DojoItem[] = [], hasPass = false): DojoSnapshot => ({
  items, hasPass, events: [], cohort: null,
});

describe('My Dojo progress', () => {
  it('counts shared labs once overall and in each path, while keeping like-named lessons separate', () => {
    const shared = lab('signals');
    const paths = ['getting-started', 'wired-interfaces'].map((slug) => path(slug, [lesson('intro'), shared]));
    const view = dashboard({ paths, labs: [shared] }, snapshot([
      progress('signals', 1, { state: 'complete', completedAt: date(1) }),
      progress('intro', 2, { kind: 'lesson', path: 'getting-started', state: 'complete', completedAt: date(2) }),
    ]));
    expect(view.coverage).toEqual({ done: 2, total: 3 });
    expect(view.lessons).toEqual({ done: 1, total: 2 });
    expect(view.tracks).toMatchObject([
      { done: 2, total: 2, finished: true },
      { done: 1, total: 2, finished: false },
    ]);
    expect(view.lead).toMatchObject({ path: 'wired-interfaces', slug: 'intro' });
  });

  it.each([true, false])('respects optional status per path (optional path first: %s)', (optionalFirst) => {
    const shared = lab('signals');
    const required = path('wired-interfaces', [shared]);
    const optional = path('getting-started', [{ ...shared, optional: true }]);
    const paths = optionalFirst ? [optional, required] : [required, optional];
    const view = dashboard({ paths, labs: [shared] }, snapshot([
      progress('signals', 1, { state: 'complete', completedAt: date(1) }),
    ]));
    expect(view.coverage).toEqual({ done: 1, total: 1 });
    expect(view.tracks.find((t) => t.slug === optional.slug)).toMatchObject({ total: 0, finished: false });
    expect(view.tracks.find((t) => t.slug === required.slug)).toMatchObject({ total: 1, finished: true });
    expect(view.skills.find((s) => s.area === 'interfaces')).toMatchObject({ done: 1, total: 1 });
  });

  it('ignores progress and path references to unpublished material', () => {
    const paths = [path('electronics', [lab('retired')])];
    const view = dashboard({ paths, labs: [] }, snapshot([
      progress('retired', 1), progress('removed', 2, { kind: 'lesson', path: 'electronics' }),
    ]));
    expect(view.coverage).toEqual({ done: 0, total: 0 });
    expect(view.recent).toEqual([]);
    expect(view.lead).toBeUndefined();
  });
});

describe('My Dojo recommendations', () => {
  it('uses current access for a first visit with no progress rows', () => {
    const labs = [lab('advanced', 'paid'), lab('intro')];
    const catalog = { paths: [path('electronics', labs)], labs };
    const free = dashboard(catalog, snapshot());
    expect(free.lead?.target).toBe('/labs/intro');
    expect(free.suggestions('practice').map((item) => item.slug)).toEqual(['intro']);
    expect(dashboard(catalog, snapshot([], true)).lead?.target).toBe('/labs/advanced');
  });

  it.each([
    { hasPass: false, accessible: true },
    { hasPass: true, accessible: false },
  ])('keeps restricted labs out of recommendations with %o', ({ hasPass, accessible }) => {
    const labs = [lab('active', 'paid'), lab('done', 'paid')];
    const view = dashboard({ paths: [path('electronics', labs)], labs }, snapshot([
      progress('active', 2, { accessible }),
      progress('done', 1, { accessible, state: 'complete', completedAt: date(1) }),
    ], hasPass));
    expect(view.labs).toEqual({ done: 1, total: 2 });
    expect(view.lead).toBeUndefined();
    expect(view.skills.find((s) => s.area === 'basics')?.example).toBeUndefined();
    for (const mode of ['course', 'short', 'practice', 'review'] as const) {
      expect(view.suggestions(mode)).toEqual([]);
    }
  });

  it('resumes the latest active lab even outside the curriculum, without treating steps as completion', () => {
    const labs = [lab('intro'), lab('extra', 'paid')];
    const paths = [path('electronics', [labs[0]!, lesson('short', 15), lesson('long', 16)])];
    const view = dashboard({ paths, labs }, snapshot([
      progress('intro', 1), progress('extra', 3, { met: ['first', 'second'] }),
    ], true));
    expect(view.lead?.target).toBe('/labs/extra/bench#resume');
    expect(view.labs).toEqual({ done: 0, total: 2 });
    expect(view.coverage).toEqual({ done: 0, total: 3 });
    expect(view.suggestions('course').map((item) => item.slug)).toEqual(['intro', 'short', 'long']);
    expect(view.suggestions('practice').map((item) => item.slug)).toEqual(['extra', 'intro']);
    expect(view.suggestions('short').map((item) => item.slug)).toEqual(['extra', 'intro', 'short']);
  });

  it('prefers the last studied path for new work, ahead of optional practice', () => {
    const paths = [
      path('electronics', [lesson('other')]),
      path('wired-interfaces', [lesson('intro'), { ...lab('extra'), optional: true }, lesson('next')]),
    ];
    const view = dashboard({ paths, labs: [lab('extra')] }, snapshot([
      progress('intro', 1, { kind: 'lesson', path: 'wired-interfaces', state: 'complete', completedAt: date(1) }),
    ]));
    expect(view.lead?.slug).toBe('next');
    expect(view.suggestions('course').map((item) => item.slug)).toEqual(['other', 'extra']);
    expect(view.suggestions('practice')[0]?.target).toBe('/labs/extra');
  });

  it('falls back to review when done and keeps completion dates independent of return visits', () => {
    const labs = [lab('first'), lab('second')];
    const view = dashboard({ paths: [], labs }, snapshot([
      progress('first', 3, { state: 'complete', completedAt: date(1) }),
      progress('second', 2, { state: 'complete', completedAt: date(2) }),
    ]));
    expect(view.lead?.target).toBe('/labs/first');
    expect(view.suggestions('review').map((item) => item.slug)).toEqual(['first', 'second']);
    expect(view.finished.map((item) => item.slug)).toEqual(['second', 'first']);
  });
});
