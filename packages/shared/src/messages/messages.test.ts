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
    const values = { year: '2026', modules: 2, items: 5, number: '1', title: 'T', minutes: 5, path: 'P', name: 'N', email: 'e@x', terms: 'Terms', privacy: 'Privacy' };
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(() => t(key, values), key).not.toThrow();
    }
  });

  it('pluralises counts', () => {
    expect(t('paths.counts', { modules: 1, items: 3 })).toBe('1 Module · 3 Items');
  });
});
