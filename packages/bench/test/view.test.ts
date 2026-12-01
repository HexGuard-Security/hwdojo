import { describe, expect, it } from 'vitest';
import type { BenchEvent } from '../src/protocol.ts';
import { BenchState, type Checks, newlyMet } from '../src/view.ts';

const recorded: BenchEvent[] = [
  { type: 'booted', board: 'arduino-uno', at: 0 },
  { type: 'serial', port: 'usb', text: 'boot\r\nhello\r\nhel', at: 1 },
  { type: 'led', id: 'L', on: true, at: 2 },
  { type: 'serial', port: 'usb', text: 'lo\r\n', at: 3 },
  { type: 'led', id: 'L', on: false, at: 502 },
];

describe('BenchState', () => {
  it('derives LED toggles and complete serial lines from the event log', () => {
    const state = new BenchState();
    state.apply(recorded);
    const view = state.view();
    expect(view.led('L')).toEqual({ on: false, toggles: 2 });
    expect(view.led('X')).toEqual({ on: false, toggles: 0 });
    expect(view.serial('usb').lines).toEqual(['boot', 'hello', 'hello']);
    expect(view.resets).toBe(0);
  });

  it('a reset clears outputs, counts the reset, and keeps an accepted Flag', () => {
    const state = new BenchState();
    state.apply(recorded);
    state.flagWasAccepted();
    state.reset();
    const view = state.view();
    expect(view.serial('usb').text).toBe('');
    expect(view.led('L').toggles).toBe(0);
    expect(view.resets).toBe(1);
    expect(view.flagAccepted).toBe(true);
  });

  it('the view is read-only for Checks', () => {
    const state = new BenchState();
    const view = state.view();
    expect(Object.isFrozen(view)).toBe(true);
    view.led('L').toggles = 99;
    expect(state.view().led('L').toggles).toBe(0);
  });
});

describe('newlyMet', () => {
  const checks: Checks = {
    blink: (b) => b.led('L').toggles >= 2,
    print: (b) => b.serial('usb').lines.includes('hello'),
    never: () => false,
    broken: () => {
      throw new Error('bug in a Check');
    },
  };

  it('returns the Steps whose Checks now pass, skipping latched ones and swallowing broken Checks', () => {
    const state = new BenchState();
    state.apply(recorded);
    expect(newlyMet(checks, state.view(), new Set())).toEqual(['blink', 'print']);
    expect(newlyMet(checks, state.view(), new Set(['blink']))).toEqual(['print']);
  });
});
