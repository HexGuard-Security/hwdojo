import { describe, expect, it } from 'vitest';
import { safeNext } from './next.ts';

describe('safeNext', () => {
  it('follows paths on this site', () => {
    expect(safeNext('/paths/uart?x=1')).toBe('/paths/uart?x=1');
    expect(safeNext('/account#delete')).toBe('/account#delete');
  });
  it('never sends anyone to another site, however the address is written', () => {
    for (const bad of [null, '', '//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/\t/evil.example', '/\n/evil.example', '/\r\\evil.example', '/.//evil.example']) {
      expect(safeNext(bad), JSON.stringify(bad)).toBe('/');
    }
  });
});
