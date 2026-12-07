import type { DebugPort } from './engines/rp2040.ts';
import type { BenchEvent } from './protocol.ts';
import { BAUD_RATES, type BoardInfo, IO_LEVELS, type PadSignal, TOOLS } from './registry.ts';
import { CanAdapter, type CanBus } from './can.ts';
import { I2cAdapter, type I2cBus } from './i2c.ts';
import { type SpiChip, SpiProgrammer } from './spi.ts';
import { SwdProbe } from './swd.ts';
import { type Annotation, decodeI2c, decodeSpi, decodeWiegand, decodedText, i2cWaves, type Level, type SpiTransaction, spiWaves, type Edge as WireEdge } from './analyzer.ts';
import { type Edge, frameEdges, measure, receive } from './uart.ts';

/** The logic analyzer's protocol decoders, and the channels each reads (shown next to the setting). */
export const DECODERS = ['uart', 'i2c', 'spi', 'wiegand'] as const;
export type Decoder = (typeof DECODERS)[number];
const ANALYZER_CHANNELS = ['CH0', 'CH1', 'CH2', 'CH3'] as const;

/** What the Tools can reach on a Board: time, and whichever of a UART and a debug port it has. */
export interface ToolTarget {
  /** Clock cycles per second, for turning cycle counts into line timing. */
  readonly frequency: number;
  millis(): number;
  cycles(): number;
  uartBaud?(): number;
  writeRx?(bytes: number[]): void;
  debugPort?(): DebugPort | null;
  /** The Board's SPI flash chip, as a programmer on a test clip reaches it. */
  spiFlash?(): SpiChip | null;
  /** The Board's I2C bus (its devices and the traffic on it). */
  i2cBus?(): I2cBus | null;
  /** The Board's CAN bus. */
  canBus?(): CanBus | null;
}

const MAX_EDGES = 50_000;
const CAPTURE_MS = 20;

/**
 * The Tool models, inside the Worker next to the emulator. They see the Board
 * only through its pads, as real instruments would.
 */
export class ToolRack {
  private board: BoardInfo;
  private engine: ToolTarget;
  private probe: SwdProbe | null = null;
  private programmer: SpiProgrammer | null = null;
  private i2c: I2cAdapter | null = null;
  private can: CanAdapter | null = null;
  private readonly resetTarget: (halt: boolean) => void;
  /** The board's processor is held in reset by the programmer's RST lead. */
  private heldInReset = false;
  private emit: (e: BenchEvent) => void;
  /** tool → lead → pad id */
  private wiring = new Map<string, Map<string, string | null>>();
  private adapterBaud = 9600;
  /** The UART adapter's I/O voltage jumper, in volts. */
  private adapterVolts = 3.3;
  /** The adapter already said once that it won't over-drive the Board's RX pin. */
  private warnedOverdrive = false;
  /** The logic analyzer's decoder: UART on CH0; I2C with SDA on CH0 and SCL on CH1; SPI with CS, CLK, MOSI, MISO on CH0–CH3; Wiegand with D0 on CH0 and D1 on CH1. */
  private decoder: Decoder = 'uart';
  /** SPI transactions on the flash chip's pins (the latest 8), for the logic analyzer. */
  private spiTransactions: SpiTransaction[] = [];
  /** The device's UART TX line as it really toggled. */
  private txEdges: Edge[] = [];
  /** A door reader's Wiegand D0 and D1 lines as they really toggled (the latest few thousand edges). */
  private wiegandEdges: [Edge[], Edge[]] = [[], []];

  constructor(
    board: BoardInfo,
    engine: ToolTarget,
    emit: (e: BenchEvent) => void,
    resetTarget: (halt: boolean) => void = () => {},
    /** The Bench's files (dumps, uploads, patched copies), for flash write_image. */
    file: (name: string) => Uint8Array | null = () => null,
  ) {
    this.board = board;
    this.engine = engine;
    this.emit = emit;
    this.resetTarget = resetTarget;
    if (board.tools.includes('spi-programmer')) {
      const on = (lead: string, signal: PadSignal) => this.lead('spi-programmer', lead) === signal;
      this.programmer = new SpiProgrammer({
        tool: 'spi-programmer',
        chip: () => this.recorded(this.engine.spiFlash?.() ?? null),
        // Every clip lead on its own pin: power, ground, chip select, clock and both data lines.
        wiredOk: () => on('GND', 'gnd') && on('VCC', 'vcc') && on('CS', 'spi-cs') && on('CLK', 'spi-clk') && on('MOSI', 'spi-mosi') && on('MISO', 'spi-miso'),
        resetHeld: () => this.heldInReset,
        emit,
        millis: () => this.engine.millis(),
        file,
      });
    }
    if (board.tools.includes('i2c-adapter')) {
      this.i2c = new I2cAdapter({
        tool: 'i2c-adapter',
        bus: () => this.engine.i2cBus?.() ?? null,
        devices: () => this.engine.i2cBus?.()?.devices ?? [],
        wiredOk: () => this.lead('i2c-adapter', 'GND') === 'gnd' && this.lead('i2c-adapter', 'SDA') === 'i2c-sda' && this.lead('i2c-adapter', 'SCL') === 'i2c-scl',
        emit,
        millis: () => this.engine.millis(),
      });
    }
    if (board.tools.includes('can-adapter')) {
      const on = (lead: string) => this.lead('can-adapter', lead);
      this.can = new CanAdapter({
        tool: 'can-adapter',
        bus: () => this.engine.canBus?.() ?? null,
        // Both wires and a shared ground: clean. CANH and CANL crossed: every bit reads inverted.
        wiring: () =>
          on('GND') !== 'gnd' ? 'open' : on('CANH') === 'can-h' && on('CANL') === 'can-l' ? 'ok' : on('CANH') === 'can-l' && on('CANL') === 'can-h' ? 'swapped' : 'open',
        emit,
        millis: () => this.engine.millis(),
      });
      this.can.retarget();
    }
    if (board.tools.includes('swd-probe')) {
      this.probe = new SwdProbe({
        tool: 'swd-probe',
        target: () => this.engine.debugPort?.() ?? null,
        wiredOk: () => this.lead('swd-probe', 'GND') === 'gnd' && this.lead('swd-probe', 'SWDIO') === 'swdio' && this.lead('swd-probe', 'SWCLK') === 'swclk',
        emit,
        millis: () => this.engine.millis(),
        resetTarget,
        file,
      });
    }
  }

  /** The Board was rebuilt (a target reset): Tools keep their wiring and point at the new one. */
  retarget(engine: ToolTarget): void {
    this.engine = engine;
    this.probe?.targetReset();
    this.can?.retarget();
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
    this.probe?.wiringChanged();
    if (tool === 'i2c-adapter') this.i2c?.wiringChanged();
    // The programmer's RST lead on the reset pad holds the processor in reset (it stops); taking
    // it off releases reset, and the board boots again.
    const held = this.lead('spi-programmer', 'RST') === 'reset' && this.lead('spi-programmer', 'GND') === 'gnd';
    if (held !== this.heldInReset) {
      this.heldInReset = held;
      this.resetTarget(held);
    }
  }

  /** The flash chip as seen on its pins: every transaction is recorded, for the logic analyzer. */
  private recorded(chip: SpiChip | null): SpiChip | null {
    if (!chip) return null;
    let tx: SpiTransaction | null = null;
    const now = () => (this.engine.cycles() / this.engine.frequency) * 1e6;
    return {
      size: chip.size,
      select: (on: boolean) => {
        chip.select(on);
        if (on) tx = { atUs: now(), mosi: [], miso: [], total: 0 };
        else if (tx) {
          this.spiTransactions.push(tx);
          if (this.spiTransactions.length > 8) this.spiTransactions.shift();
          tx = null;
        }
      },
      transfer: (out: number) => {
        const back = chip.transfer(out);
        if (tx) {
          tx.total += 1;
          // Keep the start of a long read: the command, its address and the first bytes are what matter.
          if (tx.mosi.length < 16) {
            tx.mosi.push(out & 0xff);
            tx.miso.push(back & 0xff);
          }
        }
        return back;
      },
    };
  }

  set(tool: string, key: string, value: number): void {
    if (tool === 'logic-analyzer' && key === 'decoder' && DECODERS[value]) {
      this.decoder = DECODERS[value];
      this.emit({ type: 'setting', tool, key, value, at: this.engine.millis() });
      return;
    }
    if (tool === 'uart-adapter' && key === 'baud' && BAUD_RATES.includes(value)) {
      this.adapterBaud = value;
      this.emit({ type: 'setting', tool, key, value, at: this.engine.millis() });
    }
    if (tool === 'uart-adapter' && key === 'level' && IO_LEVELS.includes(value)) {
      this.adapterVolts = value / 1000;
      this.warnedOverdrive = false;
      this.emit({ type: 'setting', tool, key, value, at: this.engine.millis() });
    }
  }

  /** A byte the device transmitted: it becomes line edges, and the adapter decodes it at its own baud. */
  onDeviceTx(byte: number, cycle: number): void {
    const deviceBaud = this.engine.uartBaud?.() || 9600;
    this.txEdges.push(...frameEdges(byte, cycle, deviceBaud, this.engine.frequency));
    if (this.txEdges.length > MAX_EDGES) this.txEdges.splice(0, this.txEdges.length - MAX_EDGES);

    // The adapter hears the device only with its RX lead on the TX pad and a shared ground.
    if (this.lead('uart-adapter', 'RX') === 'uart-tx' && this.lead('uart-adapter', 'GND') === 'gnd') {
      // A receiver sees a high only above its input-high threshold (about 0.65 × its own supply): a
      // 1.8 V console's highs never reach a 3.3 V adapter's, so every byte arrives as noise.
      const got = this.boardVolts >= 0.65 * this.adapterVolts ? receive(byte, deviceBaud, this.adapterBaud, this.engine.frequency) : null;
      const ch = got === null ? '·' : got === 10 || got === 13 || got === 8 || (got >= 32 && got < 127) ? String.fromCharCode(got) : '·';
      this.emit({ type: 'serial', port: 'uart-adapter', text: ch, at: this.engine.millis() });
    }
  }

  /** Text typed into the adapter's terminal, sent at the adapter's baud to whatever its TX lead touches. */
  input(tool: string, text: string): void {
    if (tool === 'swd-probe') {
      for (const line of text.split('\n')) this.probe?.command(line);
      return;
    }
    if (tool === 'spi-programmer') {
      for (const line of text.split('\n')) this.programmer?.command(line);
      return;
    }
    if (tool === 'i2c-adapter') {
      for (const line of text.split('\n')) this.i2c?.command(line);
      return;
    }
    if (tool === 'can-adapter') {
      for (const line of text.split('\n')) this.can?.command(line);
      return;
    }
    if (tool !== 'uart-adapter') return;
    if (this.lead('uart-adapter', 'TX') !== 'uart-rx' || this.lead('uart-adapter', 'GND') !== 'gnd') return;
    // Driving 3.3 V into a 1.8 V input pushes current through its protection diodes and can damage
    // the pin: the Bench holds the adapter's TX instead, and says why (once per setting).
    if (this.adapterVolts > this.boardVolts + 0.3) {
      if (!this.warnedOverdrive) {
        this.warnedOverdrive = true;
        this.emit({ type: 'serial', port: 'uart-adapter', text: `\n[adapter] TX held: the adapter is set to ${this.adapterVolts} V but the pad it drives is a ${this.boardVolts} V input. Over-driving it could damage the pin.\n`, at: this.engine.millis() });
      }
      return;
    }
    // A 1.8 V adapter's highs don't reach a 3.3 V input's threshold: the Board hears nothing.
    if (this.adapterVolts < 0.65 * this.boardVolts) return;
    const deviceBaud = this.engine.uartBaud?.() || 9600;
    const bytes = [...text]
      .map((c) => receive(c.charCodeAt(0) & 0xff, this.adapterBaud, deviceBaud, this.engine.frequency))
      .filter((b): b is number => b !== null);
    this.engine.writeRx?.(bytes);
  }

  /** The console UART's logic high on this Board. */
  private get boardVolts(): number {
    return this.board.ioVolts ?? 3.3;
  }

  /** DC volts between V and COM, once both leads sit on pads. */
  private readMeter(): void {
    const com = this.lead('multimeter', 'COM');
    const v = this.lead('multimeter', 'V');
    if (!com || !v) return;
    // SWCLK is held low; SWDIO idles high; a pad that goes nowhere floats (no reading).
    // Ground, a clock held low and a reset pad held down read 0 V; CAN wires 2.5 V; everything else 3.3 V.
    // An idle (recessive) CAN bus sits with both wires at half the transceiver's supply.
    // Supply rails read their voltage; console pads idle at the console's logic high.
    const level = (s: PadSignal) =>
      s === 'gnd' || s === 'swclk' || s === 'spi-clk' || (s === 'reset' && this.heldInReset)
        ? 0
        : s === 'can-h' || s === 'can-l'
          ? 2.5
          : s === 'vcc-5v'
            ? 5
            : s === 'vcc-1v8'
              ? 1.8
              : s === 'uart-tx' || s === 'uart-rx'
                ? this.boardVolts
                : 3.3;
    const floating = com === 'nc' || v === 'nc';
    const volts = !floating && (com === 'gnd' || v === 'gnd') ? level(v) - level(com) : null; // no ground on either lead: nothing to read against
    this.emit({ type: 'meter', tool: 'multimeter', volts: volts === null ? null : Math.round(volts * 100) / 100, at: this.engine.millis() });
  }

  /** A level change on a Wiegand line (0 = D0, 1 = D1), from the Board. */
  onWiegand(line: 0 | 1, level: 0 | 1, cycle: number): void {
    const edges = this.wiegandEdges[line];
    edges.push({ cycle, level });
    if (edges.length > MAX_EDGES) edges.splice(0, edges.length - MAX_EDGES);
  }

  /** A pad's resting level on the analyzer: ground, held clocks and a held reset read low; the rest (and a loose lead) idle high. */
  private restLevel(signal: PadSignal | null): Level {
    if (!signal || signal === 'nc') return 1;
    return signal === 'gnd' || signal === 'swclk' || signal === 'spi-clk' || signal === 'spi-mosi' || (signal === 'reset' && this.heldInReset) ? 0 : 1;
  }

  /**
   * A capture: up to four channels, each the level of the pad its lead is on, and the chosen decoder
   * run over the channels it reads. UART: the latest 20 ms of the TX line, measured. I2C and SPI:
   * the latest burst of bus traffic (a few transactions, back to back), decoded.
   */
  capture(tool: string): void {
    if (tool !== 'logic-analyzer') return;
    const grounded = this.lead('logic-analyzer', 'GND') === 'gnd';
    const signals = ANALYZER_CHANNELS.map((ch) => this.lead('logic-analyzer', ch));
    const pads = ANALYZER_CHANNELS.map((ch) => this.wiring.get(tool)?.get(ch) ?? null);
    let durationUs: number;
    let lines: Partial<Record<PadSignal, WireEdge[]>> = {};
    let annotations: Annotation[] = [];
    let measurements: ReturnType<typeof measure> | null = null;
    const CPU_HZ = this.engine.frequency;

    if (this.decoder === 'uart') {
      const now = this.engine.cycles();
      const windowCycles = (CAPTURE_MS / 1000) * CPU_HZ;
      let edges: Edge[] = [];
      let end = now;
      if (grounded && signals[0] === 'uart-tx' && this.txEdges.length) {
        end = this.txEdges.at(-1)?.cycle ?? now;
        edges = this.txEdges.filter((e) => e.cycle >= end - windowCycles);
        end += Math.round(CPU_HZ / 1000); // a millisecond of idle after the burst
      }
      const start = end - windowCycles;
      durationUs = (windowCycles / CPU_HZ) * 1e6;
      lines = { 'uart-tx': edges.slice(0, 600).map((e) => ({ us: Math.round(((e.cycle - start) / CPU_HZ) * 1e6 * 100) / 100, level: e.level })) };
      measurements = grounded && signals[0] ? measure(edges, CPU_HZ, start, end) : null;
    } else if (this.decoder === 'i2c') {
      const all = this.engine.i2cBus?.()?.transactions ?? [];
      const last = all.at(-1);
      const burst = last ? all.filter((t) => last.atUs - t.atUs < 5000).slice(-3) : [];
      const waves = i2cWaves(burst, 20);
      durationUs = Math.max(200, waves.endUs + 20);
      lines = { 'i2c-sda': waves.sda, 'i2c-scl': waves.scl };
    } else if (this.decoder === 'wiegand') {
      // The latest frame on the reader's lines: back from the last edge to the first gap of 20 ms or more.
      const [d0, d1] = this.wiegandEdges;
      const all = [...d0, ...d1].sort((a, b) => a.cycle - b.cycle);
      const gap = CPU_HZ / 50;
      let first = all.length - 1;
      while (first > 0 && all[first]!.cycle - all[first - 1]!.cycle < gap) first--;
      const startCycle = all.length ? all[first]!.cycle - CPU_HZ / 2000 : this.engine.cycles();
      const endCycle = all.length ? all.at(-1)!.cycle + CPU_HZ / 2000 : startCycle + (CAPTURE_MS / 1000) * CPU_HZ;
      const toUs = (e: Edge) => ({ us: Math.round(((e.cycle - startCycle) / CPU_HZ) * 1e6 * 100) / 100, level: e.level });
      const inFrame = (e: Edge) => e.cycle >= startCycle && e.cycle <= endCycle;
      durationUs = ((endCycle - startCycle) / CPU_HZ) * 1e6;
      lines = { 'wiegand-d0': d0.filter(inFrame).map(toUs), 'wiegand-d1': d1.filter(inFrame).map(toUs) };
    } else {
      const burst = this.spiTransactions.slice(-2);
      const waves = spiWaves(burst, 10);
      durationUs = Math.max(100, waves.endUs + 10);
      lines = { 'spi-cs': waves.cs, 'spi-clk': waves.clk, 'spi-mosi': waves.mosi, 'spi-miso': waves.miso };
    }

    // Without a shared ground nothing is measured: every channel reads flat.
    const channels = ANALYZER_CHANNELS.map((lead, i) => {
      const signal = signals[i] ?? null;
      const idle = this.restLevel(signal);
      const edges = grounded && signal ? (lines[signal] ?? []) : [];
      return { lead, pad: pads[i] ?? null, idle, edges };
    });
    if (grounded) {
      const ch = (i: number) => channels[i]!;
      if (this.decoder === 'i2c') annotations = decodeI2c(ch(0).edges, ch(1).edges, { sda: ch(0).idle, scl: ch(1).idle });
      if (this.decoder === 'wiegand') annotations = decodeWiegand(ch(0).edges, ch(1).edges);
      if (this.decoder === 'spi') annotations = decodeSpi(ch(0).edges, ch(1).edges, ch(2).edges, ch(3).edges, { cs: ch(0).idle, clk: ch(1).idle, mosi: ch(2).idle, miso: ch(3).idle });
    }
    const first = channels[0]!;
    this.emit({
      type: 'capture',
      tool,
      channel: first.pad,
      grounded,
      idle: first.idle,
      durationUs,
      edges: first.edges,
      measurements,
      decoder: this.decoder,
      channels,
      annotations,
      decoded: decodedText(annotations),
      at: this.engine.millis(),
    });
  }
}
