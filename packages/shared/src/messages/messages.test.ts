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

  it('parses every message in the catalogue', () => {
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(() => t(key, { year: '2026' })).not.toThrow();
    }
  });
});
