import { beforeEach, describe, expect, it } from 'vitest';
import { TerminalAnnouncements } from './bench-announcements.ts';

let announcements: TerminalAnnouncements;
beforeEach(() => {
  announcements = new TerminalAnnouncements(
    [
      ['usb', 'USB'],
      ['uart', 'UART'],
    ],
    (label, count) => `${label}: ${count} new`,
  );
});

describe('Terminal announcements', () => {
  it('says nothing when there is nothing new', () => {
    expect(announcements.next(1000, false)).toBeNull();
    expect(announcements.next(2000, true)).toBeNull();
  });

  it.each([
    { readAloud: false, later: 'USB: 2 new' },
    { readAloud: true, later: 'tick. tock' },
  ])('announces a response by itself and keeps new lines for a later tick (read aloud: $readAloud)', ({ readAloud, later }) => {
    announcements.commandSent(1000);
    announcements.add('uart', ['help', '', 'commands: dump'], 1200);
    announcements.add('usb', ['tick', 'tock'], 2500);
    expect(announcements.next(2600, readAloud)).toBe('help. commands: dump');
    expect(announcements.next(3600, readAloud)).toBe(later);
    expect(announcements.next(9000, readAloud)).toBeNull();
  });

  it('waits until the response is complete', () => {
    announcements.commandSent(1000);
    announcements.add('uart', ['one'], 1100);
    expect(announcements.next(2499, false)).toBeNull();
    announcements.add('uart', ['two'], 2499);
    expect(announcements.next(2500, false)).toBe('one. two');
  });

  it('keeps a response still pending when the next command is sent', () => {
    announcements.commandSent(1000);
    announcements.add('uart', ['first'], 1100);
    announcements.commandSent(2000);
    announcements.add('uart', ['second'], 2100);
    expect(announcements.next(3000, false)).toBeNull();
    expect(announcements.next(4000, false)).toBe('first. second');
  });

  it('does not let a blank response hold back new lines', () => {
    announcements.commandSent(1000);
    announcements.add('uart', ['', ''], 1100);
    announcements.add('usb', ['tick'], 2500);
    expect(announcements.next(3000, false)).toBe('USB: 1 new');
  });

  it('combines two busy ports into one announcement', () => {
    announcements.add('uart', ['a', 'b'], 100);
    announcements.add('usb', ['c'], 200);
    expect(announcements.next(1000, false)).toBe('USB: 1 new. UART: 2 new');
  });

  it('summarises each port at most every 3 seconds, counting every line since its last summary', () => {
    announcements.add('usb', ['1'], 900);
    expect(announcements.next(1000, false)).toBe('USB: 1 new');
    announcements.add('usb', ['2', ''], 1500);
    announcements.add('uart', ['x'], 1500);
    // The other port has its own limit.
    expect(announcements.next(2000, false)).toBe('UART: 1 new');
    announcements.add('usb', ['3'], 2500);
    expect(announcements.next(3999, false)).toBeNull();
    expect(announcements.next(4000, false)).toBe('USB: 3 new');
  });

  it('reads every line of every port without waiting in read-aloud mode', () => {
    announcements.add('usb', ['one', '', 'two'], 900);
    announcements.add('uart', ['three'], 900);
    expect(announcements.next(1000, true)).toBe('one. two. three');
    announcements.add('usb', ['four'], 1500);
    expect(announcements.next(2000, true)).toBe('four');
  });

  it('reads lines still waiting for a summary when read-aloud is turned on', () => {
    announcements.add('usb', ['one'], 900);
    announcements.next(1000, false);
    announcements.add('usb', ['two', 'three'], 1500);
    expect(announcements.next(2000, false)).toBeNull();
    expect(announcements.next(3000, true)).toBe('two. three');
  });

  it('forgets the response, new lines and timing on reset', () => {
    announcements.add('usb', ['old'], 900);
    announcements.next(1000, false);
    announcements.add('usb', ['old'], 1100);
    announcements.commandSent(1200);
    announcements.add('uart', ['old response'], 1300);
    announcements.reset();
    expect(announcements.next(9000, false)).toBeNull();

    announcements.add('usb', ['before'], 9000);
    expect(announcements.next(9000, false)).toBe('USB: 1 new');
    announcements.commandSent(9100);
    announcements.reset();
    // Neither the open response window nor the 3-second limit carries over.
    announcements.add('usb', ['a', 'b'], 9200);
    expect(announcements.next(9300, false)).toBe('USB: 2 new');
  });
});
