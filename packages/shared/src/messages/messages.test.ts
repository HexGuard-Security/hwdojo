import { describe, expect, it } from 'vitest';
import { en } from './en.ts';
import { t } from './index.ts';

describe('t', () => {
  it('returns plain messages unchanged', () => {
    expect(t('nav.paths')).toBe('Paths');
  });

  it('formats ICU arguments', () => {
    expect(t('footer.copyright', { year: '2026' })).toBe('© 2026 hwdojo. All rights reserved.');
  });

  it('formats every message in the catalogue', () => {
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      // Supply a number for every placeholder the message uses, so new strings are covered automatically.
      const names = [...en[key].matchAll(/\{\s*(\w+)/g)].map((m) => m[1] ?? '');
      const values = Object.fromEntries(names.map((n) => [n, 1]));
      expect(() => t(key, values), key).not.toThrow();
    }
  });

  it('calls a Retired Lab a Lab, not a Lesson in a Path', () => {
    expect(t('retired.lab')).toBe('This Lab is retired. It stays here for reference, but it is no longer listed.');
  });

  it('says who can read the Steps on a small screen: a Paid Lab also needs a Pass', () => {
    const start = 'Running this Lab needs a computer or a tablet in landscape.';
    expect(t('lab.largerScreen', { access: 'free' })).toBe(`${start} Signed-in Learners can still read the Steps on this screen.`);
    expect(t('lab.largerScreen', { access: 'paid' })).toBe(`${start} Signed-in Learners with a Pass can still read the Steps on this screen.`);
  });

  it('pluralises counts', () => {
    expect(t('paths.counts', { modules: 1, items: 3 })).toBe('1 Module · 3 Items');
  });
});
