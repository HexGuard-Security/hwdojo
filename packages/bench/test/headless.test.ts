import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pathToFileURL } from 'node:url';
import { BenchCore } from '../src/core.ts';
import { BenchState, type Checks, newlyMet } from '../src/view.ts';

// The Lab's own Checks file, loaded the way the content build sees it (it lives outside this package).
const checks = (
  (await import(pathToFileURL(resolve(import.meta.dirname, '../../../content/labs/blink-serial/checks.ts')).href)) as { default: Checks }
).default;
import type { BenchEvent } from '../src/protocol.ts';

const firmware = readFileSync(resolve(import.meta.dirname, '../../../content/labs/blink-serial/firmware/blink_serial.hex'), 'utf8');

/** Drives the Worker protocol headless: the same core the Worker runs, stepped by hand. */
function run(ms: number): BenchEvent[] {
  const core = new BenchCore();
  core.handle({ type: 'boot', board: 'arduino-uno', firmware: { format: 'hex', data: firmware } });
  const events: BenchEvent[] = [];
  for (let t = 0; t < ms; t += 16) {
    core.advance(16);
    events.push(...core.drain());
  }
  return events;
}

describe('blink-serial on the headless Bench', () => {
  const events = run(1_600);
  const serial = events.flatMap((e) => (e.type === 'serial' ? [e.text] : [])).join('');

  it('boots', () => {
    expect(events[0]).toEqual({ type: 'booted', board: 'arduino-uno', at: 0 });
  });

  it('prints the boot banner with the (unpatched) Flag placeholder', () => {
    expect(serial).toContain('hwdojo blink-serial v2\r\nflag: @@HWDOJO_FLAG_PLACEHOLDER_@@@@\r\n');
  });

  it('prints a line on each blink', () => {
    expect(serial.match(/hello from hwdojo\r\n/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('blinks the L LED about twice a second', () => {
    const led = events.filter((e) => e.type === 'led');
    expect(led.length).toBeGreaterThanOrEqual(3);
    const gaps = led.slice(1).map((e, i) => e.at - (led[i]?.at ?? 0));
    for (const gap of gaps) expect(gap).toBeGreaterThan(450);
  });

  it('reports an unknown Board as a platform error, not a crash', () => {
    const core = new BenchCore();
    core.handle({ type: 'boot', board: 'no-such-board', firmware: { format: 'hex', data: firmware } });
    expect(core.drain()).toEqual([{ type: 'error', message: 'Unknown Board no-such-board' }]);
  });
});

describe("blink-serial's Checks against the real firmware", () => {
  it('the LED and console Steps are met by just watching; the banner Step needs the Flag', () => {
    const state = new BenchState();
    state.apply(run(1_600));
    const met = new Set(newlyMet(checks, state.view(), new Set()));
    expect([...met]).toEqual(['watch-the-led', 'read-the-serial-console']);
    state.flagWasAccepted();
    expect(newlyMet(checks, state.view(), met)).toEqual(['find-the-boot-banner']);
  });

  it('nothing is met before the board has run', () => {
    expect(newlyMet(checks, new BenchState().view(), new Set())).toEqual([]);
  });
});
