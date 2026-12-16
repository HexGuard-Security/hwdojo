import { describe, expect, it } from 'vitest';
import { threadIdOf } from './forum-ref.ts';

describe('a thread typed into the admin', () => {
  it('is found by its full address, its path, or its number', () => {
    expect(threadIdOf('https://hw101.me/forum/t/123-uart-pads')).toBe('123');
    expect(threadIdOf('/forum/t/45')).toBe('45');
    expect(threadIdOf(' 678 ')).toBe('678');
  });
  it('never takes a number from somewhere else in the address', () => {
    expect(threadIdOf('https://hw101.me/u/ada')).toBeNull();
    expect(threadIdOf('hw101')).toBeNull();
    expect(threadIdOf('')).toBeNull();
  });
});
