import type { BenchEvent } from './protocol.ts';

/**
 * What a Check may read: only facts the Learner's tools (and the Board's own
 * outputs) could observe. Never raw emulator memory or registers.
 */
export interface BenchView {
  /** A Board LED: its current state and how many times it has changed since boot. */
  led(id: string): { on: boolean; toggles: number };
  /** Everything a serial port printed since boot (capped), and its complete lines. */
  serial(port: string): { text: string; lines: string[] };
  /** Where each lead of a Tool is attached (pad id, or null). */
  wiring(tool: string): Record<string, string | null>;
  /** Every multimeter reading since boot (null: nothing to read against). */
  readings(tool: string): (number | null)[];
  /** Every logic-analyzer capture's measurements since boot. */
  captures(tool: string): { channel: string | null; edges: number; inferredBaud: number | null }[];
  /** How many times the Learner reset the Bench. */
  readonly resets: number;
  /** Whether the Learner's Flag for this Lab has been accepted. */
  readonly flagAccepted: boolean;
}

/** A Check: a pure predicate over the BenchView. No timers, no state of its own. */
export type Check = (bench: BenchView) => boolean;
export type Checks = Record<string, Check>;

const MAX_SERIAL = 64 * 1024;

/** Builds the BenchView from the event log. The platform owns it; Checks only read it. */
export class BenchState {
  private leds = new Map<string, { on: boolean; toggles: number }>();
  private ports = new Map<string, string>();
  private resetCount = 0;
  private wires = new Map<string, Record<string, string | null>>();
  private meter = new Map<string, (number | null)[]>();
  private caps = new Map<string, { channel: string | null; edges: number; inferredBaud: number | null }[]>();
  private flag = false;

  apply(events: BenchEvent[]): void {
    for (const e of events) {
      if (e.type === 'led') {
        const led = this.leds.get(e.id) ?? { on: false, toggles: 0 };
        this.leds.set(e.id, { on: e.on, toggles: led.toggles + (led.on === e.on ? 0 : 1) });
      } else if (e.type === 'wired') {
        this.wires.set(e.tool, { ...(this.wires.get(e.tool) ?? {}), [e.lead]: e.pad });
      } else if (e.type === 'meter') {
        this.meter.set(e.tool, [...(this.meter.get(e.tool) ?? []), e.volts]);
      } else if (e.type === 'capture') {
        const m = e.measurements;
        this.caps.set(e.tool, [...(this.caps.get(e.tool) ?? []), { channel: e.channel, edges: m?.edges ?? 0, inferredBaud: m?.inferredBaud ?? null }]);
      } else if (e.type === 'serial') {
        const text = (this.ports.get(e.port) ?? '') + e.text;
        this.ports.set(e.port, text.length > MAX_SERIAL ? text.slice(-MAX_SERIAL) : text);
      }
    }
  }

  /** A Bench reset starts a fresh boot: outputs clear, the reset is counted. */
  reset(): void {
    this.leds.clear();
    this.ports.clear();
    this.wires.clear();
    this.meter.clear();
    this.caps.clear();
    this.resetCount += 1;
  }

  flagWasAccepted(): void {
    this.flag = true;
  }

  view(): BenchView {
    const leds = this.leds;
    const ports = this.ports;
    const wires = this.wires;
    const meter = this.meter;
    const caps = this.caps;
    return Object.freeze({
      led: (id: string) => ({ ...(leds.get(id) ?? { on: false, toggles: 0 }) }),
      serial: (port: string) => {
        const text = ports.get(port) ?? '';
        const lines = text.replace(/\r/g, '').split('\n');
        lines.pop(); // the last element is the unfinished line
        return { text, lines };
      },
      wiring: (tool: string) => ({ ...(wires.get(tool) ?? {}) }),
      readings: (tool: string) => [...(meter.get(tool) ?? [])],
      captures: (tool: string) => (caps.get(tool) ?? []).map((c) => ({ ...c })),
      resets: this.resetCount,
      flagAccepted: this.flag,
    });
  }
}

/**
 * Runs the Checks of every unmet Step. Met Steps are latched by the caller:
 * a Check is never asked again once its Step is met. A throwing Check is unmet.
 */
export function newlyMet(checks: Checks, view: BenchView, met: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const [slug, check] of Object.entries(checks)) {
    if (met.has(slug)) continue;
    try {
      if (check(view) === true) out.push(slug);
    } catch {
      // A broken Check never crashes the Bench; the Step just stays unmet.
    }
  }
  return out;
}
