import { describe, expect, it } from 'vitest';
import { fixedClock } from './clock.ts';

describe('fixedClock', () => {
  it('stays at the given time until advanced', () => {
    const clock = fixedClock(new Date('2026-12-01T10:00:00Z'));
    expect(clock.now().toISOString()).toBe('2026-12-01T10:00:00.000Z');
    clock.advance(60_000);
    expect(clock.now().toISOString()).toBe('2026-12-01T10:01:00.000Z');
  });
});
