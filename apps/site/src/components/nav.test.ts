import { describe, expect, it } from 'vitest';
import { sectionOf } from './nav.ts';

describe('sectionOf', () => {
  it('finds the section from the URL', () => {
    expect(sectionOf('/')).toBe('home');
    expect(sectionOf('/paths')).toBe('paths');
    expect(sectionOf('/paths/getting-started/legal-and-ethics')).toBe('paths');
    expect(sectionOf('/labs/swd-dump')).toBe('labs');
    expect(sectionOf('/arsenal')).toBe('arsenal');
    expect(sectionOf('/arsenal/shuriken-mk1')).toBe('arsenal');
    expect(sectionOf('/silicon-breach')).toBe('magazine');
    expect(sectionOf('/pricing')).toBe('pricing');
    expect(sectionOf('/account')).toBe('account');
  });
  it('leaves other pages without a section', () => {
    expect(sectionOf('/legal/terms')).toBeUndefined();
    expect(sectionOf('/pathsfinder')).toBeUndefined();
  });
});
