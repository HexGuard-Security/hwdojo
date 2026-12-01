import type { AvrBoard } from './engines/avr.ts';
import type { BenchEvent } from './protocol.ts';
import { BAUD_RATES, type BoardInfo, type PadSignal, TOOLS } from './registry.ts';
import { type Edge, frameEdges, measure, receive } from './uart.ts';

const CPU_HZ = 16_000_000;
const MAX_EDGES = 50_000;
const CAPTURE_MS = 20;

/**
 * The Tool models, inside the Worker next to the emulator. They see the Board
 * only through its pads, as real instruments would.
 */
export class ToolRack {
  private board: BoardInfo;
  private engine: AvrBoard;
  private emit: (e: BenchEvent) => void;
  /** tool → lead → pad id */
  private wiring = new Map<string, Map<string, string | null>>();
  private adapterBaud = 9600;
  /** The device's UART TX line as it really toggled. */
  private txEdges: Edge[] = [];

  constructor(board: BoardInfo, engine: AvrBoard, emit: (e: BenchEvent) => void) {
    this.board = board;
    this.engine = engine;
    this.emit = emit;
  }

  private signal(pad: string | null | undefined): PadSignal | null {
    return this.board.pads.find((p) => p.id === pad)?.signal ?? null;
  }

  private lead(tool: string, lead: string): PadSignal | null {
    return this.signal(this.wiring.get(tool)?.get(lead));
  }

  attach(tool: string, lead: string, pad: string | null): void {
    if (!this.board.tools.includes(tool) || !TOOLS[tool]?.leads.includes(lead)) return;
    if (pad !== null && !this.board.pads.some((p) => p.id === pad)) return;
    const leads = this.wiring.get(tool) ?? new Map<string, string | null>();
    leads.set(lead, pad);
    this.wiring.set(tool, leads);
    this.emit({ type: 'wired', tool, lead, pad, at: this.engine.millis() });
    if (tool === 'multimeter') this.readMeter();
  }

  set(tool: string, key: string, value: number): void {
    if (tool === 'uart-adapter' && key === 'baud' && BAUD_RATES.includes(value)) {
      this.adapterBaud = value;
      this.emit({ type: 'setting', tool, key, value, at: this.engine.millis() });
    }
  }

  /** A byte the device transmitted: it becomes line edges, and the adapter decodes it at its own baud. */
  onDeviceTx(byte: number, cycle: number): void {
    const deviceBaud = this.engine.uartBaud();
    this.txEdges.push(...frameEdges(byte, cycle, deviceBaud, CPU_HZ));
    if (this.txEdges.length > MAX_EDGES) this.txEdges.splice(0, this.txEdges.length - MAX_EDGES);

    // The adapter hears the device only with its RX lead on the TX pad and a shared ground.
    if (this.lead('uart-adapter', 'RX') === 'uart-tx' && this.lead('uart-adapter', 'GND') === 'gnd') {
      const got = receive(byte, deviceBaud, this.adapterBaud, CPU_HZ);
      const ch = got === null ? '·' : got === 10 || got === 13 || got === 8 || (got >= 32 && got < 127) ? String.fromCharCode(got) : '·';
      this.emit({ type: 'serial', port: 'uart-adapter', text: ch, at: this.engine.millis() });
    }
  }

  /** Text typed into the adapter's terminal, sent at the adapter's baud to whatever its TX lead touches. */
  input(tool: string, text: string): void {
    if (tool !== 'uart-adapter') return;
    if (this.lead('uart-adapter', 'TX') !== 'uart-rx' || this.lead('uart-adapter', 'GND') !== 'gnd') return;
    const deviceBaud = this.engine.uartBaud();
    const bytes = [...text]
      .map((c) => receive(c.charCodeAt(0) & 0xff, this.adapterBaud, deviceBaud, CPU_HZ))
      .filter((b): b is number => b !== null);
    this.engine.writeRx(bytes);
  }

  /** DC volts between V and COM, once both leads sit on pads. */
  private readMeter(): void {
    const com = this.lead('multimeter', 'COM');
    const v = this.lead('multimeter', 'V');
    if (!com || !v) return;
    const level = (s: PadSignal) => (s === 'gnd' ? 0 : 3.3);
    const volts = com === 'gnd' || v === 'gnd' ? level(v) - level(com) : null; // no ground on either lead: nothing to read against
    this.emit({ type: 'meter', tool: 'multimeter', volts: volts === null ? null : Math.round(volts * 100) / 100, at: this.engine.millis() });
  }

  /** Captures the latest 20 ms of activity on CH0 (or a flat line) and measures it. */
  capture(tool: string): void {
    if (tool !== 'logic-analyzer') return;
    const ch0 = this.lead('logic-analyzer', 'CH0');
    const grounded = this.lead('logic-analyzer', 'GND') === 'gnd';
    const now = this.engine.cycles();
    const windowCycles = (CAPTURE_MS / 1000) * CPU_HZ;
    let edges: Edge[] = [];
    let end = now;
    if (grounded && ch0 === 'uart-tx' && this.txEdges.length) {
      end = this.txEdges.at(-1)?.cycle ?? now;
      edges = this.txEdges.filter((e) => e.cycle >= end - windowCycles);
      end += Math.round(CPU_HZ / 1000); // a millisecond of idle after the burst
    }
    const start = end - windowCycles;
    const idle: 0 | 1 = ch0 === 'gnd' ? 0 : 1;
    this.emit({
      type: 'capture',
      tool,
      channel: this.wiring.get(tool)?.get('CH0') ?? null,
      grounded,
      idle,
      durationUs: (windowCycles / CPU_HZ) * 1e6,
      edges: edges.slice(0, 600).map((e) => ({ us: Math.round(((e.cycle - start) / CPU_HZ) * 1e6 * 100) / 100, level: e.level })),
      measurements: grounded && ch0 ? measure(edges, CPU_HZ, start, end) : null,
      at: this.engine.millis(),
    });
  }
}
