import type { BenchEvent } from './protocol.ts';
import { BENCH_METERS } from './registry.ts';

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
  /** Recent multimeter readings since boot (null: nothing to read against). */
  readings(tool: string): (number | null)[];
  /** Recent logic-analyzer capture measurements since boot. */
  captures(tool: string): { channel: string | null; edges: number; inferredBaud: number | null; decoder: string; decoded: string }[];
  /** The SWD probe's session: connected now (and the IDCODE it read), halted now, and how often each happened. */
  debug(tool: string): { connected: boolean; halted: boolean; idcode: number | null; connects: number; halts: number };
  /**
   * The Bench's files: Tool dumps (`tool` is the Tool) and files the Learner added
   * (`opened` from their computer, `patched` in the Dump viewer). Where each starts,
   * how big it is, whether the Learner downloaded it, and a fingerprint of its bytes (two files
   * with the same fingerprint hold the same bytes, such as two matching flash reads).
   */
  artifacts(): { name: string; tool: string; address: number; size: number; downloaded: boolean; fingerprint: string }[];
  /** What the SWD probe wrote to the target, in order: bus writes (`memory`) and flash programming. */
  writes(tool: string): { kind: 'memory' | 'flash'; address: number; size: number; file: string | null; verified: boolean }[];
  /** How many times the Learner reset the Bench. */
  readonly resets: number;
  /** Whether the Learner's Flag for this Lab has been accepted. */
  readonly flagAccepted: boolean;
}

/** A quick 64-bit FNV-1a of a file's bytes, as hex: equal files, equal fingerprints. */
export function fingerprint(data: Uint8Array): string {
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < data.length; i++) {
    a = Math.imul(a ^ data[i]!, 0x01000193) >>> 0;
    b = Math.imul(b ^ data[i]!, 0x01000193) >>> 0;
    b = (b + (a >>> 13)) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** A Check: a pure predicate over the BenchView. No timers, no state of its own. */
export type Check = (bench: BenchView) => boolean;
export type Checks = Record<string, Check>;

const MAX_SERIAL = 64 * 1024;
// Live instruments can keep producing data for as long as the desk is open.
const MAX_READINGS = 1024;
const MAX_CAPTURES = 128;

/** Builds the BenchView from the event log. The platform owns it; Checks only read it. */
export class BenchState {
  private leds = new Map<string, { on: boolean; toggles: number }>();
  private ports = new Map<string, string>();
  private resetCount = 0;
  private wires = new Map<string, Record<string, string | null>>();
  private meter = new Map<string, (number | null)[]>();
  private caps = new Map<string, { channel: string | null; edges: number; inferredBaud: number | null; decoder: string; decoded: string }[]>();
  private flag = false;
  private debugs = new Map<string, { connected: boolean; halted: boolean; idcode: number | null; connects: number; halts: number }>();
  private writeLog = new Map<string, { kind: 'memory' | 'flash'; address: number; size: number; file: string | null; verified: boolean }[]>();
  private files: { name: string; tool: string; address: number; size: number; downloaded: boolean; data: Uint8Array; fingerprint: string }[] = [];

  apply(events: BenchEvent[]): void {
    for (const e of events) {
      if (e.type === 'led') {
        const led = this.leds.get(e.id) ?? { on: false, toggles: 0 };
        this.leds.set(e.id, { on: e.on, toggles: led.toggles + (led.on === e.on ? 0 : 1) });
      } else if (e.type === 'wired') {
        this.wires.set(e.tool, { ...(this.wires.get(e.tool) ?? {}), [e.lead]: e.pad });
      } else if (e.type === 'meter') {
        const readings = this.meter.get(e.tool) ?? [];
        readings.push(e.volts);
        if (readings.length > MAX_READINGS) readings.shift();
        this.meter.set(e.tool, readings);
      } else if (e.type === 'capture') {
        const m = e.measurements;
        const caps = this.caps.get(e.tool) ?? [];
        caps.push({ channel: e.channel, edges: m?.edges ?? 0, inferredBaud: m?.inferredBaud ?? null, decoder: e.decoder ?? 'uart', decoded: e.decoded ?? '' });
        if (caps.length > MAX_CAPTURES) caps.shift();
        this.caps.set(e.tool, caps);
      } else if (e.type === 'debug') {
        const d = this.debugs.get(e.tool) ?? { connected: false, halted: false, idcode: null, connects: 0, halts: 0 };
        this.debugs.set(e.tool, {
          connected: e.connected,
          halted: e.halted,
          idcode: e.idcode,
          connects: d.connects + (e.connected && !d.connected ? 1 : 0),
          halts: d.halts + (e.halted && !d.halted ? 1 : 0),
        });
      } else if (e.type === 'artifact') {
        // A file of the same name replaces the earlier one, as saving over a file would.
        this.files = [...this.files.filter((f) => f.name !== e.name), { name: e.name, tool: e.tool, address: e.address, size: e.data.length, downloaded: false, data: e.data, fingerprint: fingerprint(e.data) }];
      } else if (e.type === 'write') {
        const { kind, address, size, file, verified } = e;
        this.writeLog.set(e.tool, [...(this.writeLog.get(e.tool) ?? []), { kind, address, size, file, verified }]);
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
    this.debugs.clear();
    this.files = [];
    this.writeLog.clear();
    this.resetCount += 1;
  }

  /** The Learner downloaded a file from the Downloads menu. */
  downloaded(name: string): void {
    for (const f of this.files) if (f.name === name) f.downloaded = true;
  }

  /** A file's bytes, for the Downloads menu and the dump viewer (never part of the BenchView). */
  artifactData(name: string): Uint8Array | null {
    return this.files.find((f) => f.name === name)?.data ?? null;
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
    const debugs = this.debugs;
    const files = this.files;
    const writeLog = this.writeLog;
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
      debug: (tool: string) => ({ ...(debugs.get(tool) ?? { connected: false, halted: false, idcode: null, connects: 0, halts: 0 }) }),
      artifacts: () => files.map((f) => ({ name: f.name, tool: f.tool, address: f.address, size: f.size, downloaded: f.downloaded, fingerprint: f.fingerprint })),
      writes: (tool: string) => (writeLog.get(tool) ?? []).map((w) => ({ ...w })),
      resets: this.resetCount,
      flagAccepted: this.flag,
    });
  }
}

/** Older checks name the one meter that originally shipped with the lab. Give each
 * extra meter a turn as that meter, keeping its wiring and readings together.
 * A readings-only check (e.g. three rails) may also use measurements made in parallel.
 */
function meterChecks(view: BenchView) {
  const extras = BENCH_METERS.slice(1).filter((id) => Object.keys(view.wiring(id)).length);
  const alternatives = extras.map((id): BenchView => Object.freeze({
    ...view,
    wiring: (tool: string) => view.wiring(tool === 'multimeter' ? id : tool),
    readings: (tool: string) => view.readings(tool === 'multimeter' ? id : tool),
  }));
  return (check: Check) => {
    if (check(view) === true) return true;
    if (!alternatives.length) return false;
    if (alternatives.some((v) => check(v) === true)) return true;
    let usesWiring = false;
    const pooled = Object.freeze({
      ...view,
      wiring: (tool: string) => {
        if (tool === 'multimeter') usesWiring = true;
        return view.wiring(tool);
      },
      readings: (tool: string) => tool === 'multimeter' ? BENCH_METERS.flatMap((id) => view.readings(id)) : view.readings(tool),
    });
    return check(pooled) === true && !usesWiring;
  };
}

/**
 * Runs the Checks of every unmet Step. Met Steps are latched by the caller:
 * a Check is never asked again once its Step is met. A throwing Check is unmet.
 */
export function newlyMet(checks: Checks, view: BenchView, met: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const passes = meterChecks(view);
  for (const [slug, check] of Object.entries(checks)) {
    if (met.has(slug)) continue;
    try {
      if (passes(check)) out.push(slug);
    } catch {
      // A broken Check never crashes the Bench; the Step just stays unmet.
    }
  }
  return out;
}
