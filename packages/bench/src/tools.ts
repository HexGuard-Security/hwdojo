import type { DebugPort } from './engines/rp2040.ts';
import type { BenchEvent } from './protocol.ts';
import { BAUD_RATES, BENCH_METERS, type BoardInfo, IO_LEVELS, type PadSignal, TOOLS } from './registry.ts';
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
const LED_WINDOW_MS = 5000;
const REFRESH_MS = 1000 / 3;

type Sampler = Extract<BenchEvent, { type: 'sample' }>['tool'];
const isSampler = (tool: string): tool is Sampler => tool === 'logic-probe' || tool === 'frequency-counter';
function source(signal: PadSignal): Decoder | null {
  if (signal === 'uart-tx' || signal === 'led') return 'uart';
  if (signal.startsWith('i2c-')) return 'i2c';
  if (signal.startsWith('spi-')) return 'spi';
  if (signal.startsWith('wiegand-')) return 'wiegand';
  return null;
}
interface Trace {
  durationUs: number;
  lines: Partial<Record<PadSignal, WireEdge[]>>;
  initial?: Partial<Record<PadSignal, Level>>;
  measurements?: ReturnType<typeof measure>;
  shortened?: Extract<BenchEvent, { type: 'capture' }>['shortened'];
}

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
  private follow = false;
  /** The last edge or bus transaction seen by each live instrument on each of its connected pins. */
  private watching = new Map<string, Map<PadSignal, object | undefined>>();
  private refreshMs = 0;
  /** SPI transactions on the flash chip's pins (the latest 8), for the logic analyzer. */
  private spiTransactions: SpiTransaction[] = [];
  /** The device's UART TX line as it really toggled. */
  private txEdges: Edge[] = [];
  /** The cycle each recent character's start bit began, so a capture decodes only whole characters. */
  private txStarts: number[] = [];
  /** The emulated UART may enqueue several bytes more quickly than its shift register can send them. */
  private txReady = 0;
  private ledEdges: Edge[] = [];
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
    // Each CPU starts its own cycle counter at zero.
    this.txReady = 0;
    this.txEdges = [];
    this.txStarts = [];
    this.ledEdges = [];
    this.wiegandEdges = [[], []];
    this.probe?.targetReset();
    this.can?.retarget();
  }

  private signal(pad: string | null | undefined): PadSignal | null {
    return this.board.pads.find((p) => p.id === pad)?.signal ?? null;
  }

  private lead(tool: string, lead: string): PadSignal | null {
    return this.signal(this.wiring.get(tool)?.get(lead));
  }

  private supports(tool: string): boolean {
    if (this.board.tools.includes(tool)) return true;
    if (!this.board.tools.includes('multimeter')) return false;
    return BENCH_METERS.includes(tool) || isSampler(tool) || (tool === 'logic-analyzer' && this.board.pads.some((pad) => pad.signal === 'uart-tx'));
  }

  attach(tool: string, lead: string, pad: string | null): void {
    if (!this.supports(tool) || !TOOLS[tool]?.leads.includes(lead)) return;
    if (pad !== null && !this.board.pads.some((p) => p.id === pad)) return;
    const leads = this.wiring.get(tool) ?? new Map<string, string | null>();
    leads.set(lead, pad);
    this.wiring.set(tool, leads);
    this.emit({ type: 'wired', tool, lead, pad, at: this.engine.millis() });
    if (BENCH_METERS.includes(tool)) this.readMeter(tool, pad === null);
    if (isSampler(tool) || tool === 'logic-analyzer') this.watch(tool);
    if (isSampler(tool)) this.sample(tool);
    this.probe?.wiringChanged();
    if (tool === 'i2c-adapter') this.i2c?.wiringChanged();
    // The programmer's RST lead on the reset pad holds the processor in reset (it stops); taking
    // it off releases reset, and the board boots again.
    const held = this.lead('spi-programmer', 'RST') === 'reset' && this.lead('spi-programmer', 'GND') === 'gnd';
    if (held !== this.heldInReset) {
      this.heldInReset = held;
      this.resetTarget(held);
      this.refresh('reset');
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
    if (tool === 'logic-analyzer' && this.supports(tool)) {
      if (key === 'decoder' && DECODERS[value]) this.decoder = DECODERS[value];
      else if (key === 'follow' && (value === 0 || value === 1)) this.follow = value === 1;
      else return;
      this.watch(tool);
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
    const start = Math.max(cycle, this.txReady);
    this.txEdges.push(...frameEdges(byte, start, deviceBaud, this.engine.frequency));
    this.txStarts.push(start);
    this.txReady = start + Math.round((10 * this.engine.frequency) / deviceBaud);
    if (this.txEdges.length > MAX_EDGES) this.txEdges.splice(0, this.txEdges.length - MAX_EDGES);
    if (this.txStarts.length > MAX_EDGES) this.txStarts.splice(0, this.txStarts.length - MAX_EDGES);

    // The adapter hears the device only with its RX lead on the TX pad and a shared ground.
    if (this.lead('uart-adapter', 'RX') === 'uart-tx' && this.lead('uart-adapter', 'GND') === 'gnd') {
      // A receiver sees a high only above its input-high threshold (about 0.65 × its own supply): a
      // 1.8 V console's highs never reach a 3.3 V adapter's, so every byte arrives as noise.
      const got = this.boardVolts >= 0.65 * this.adapterVolts ? receive(byte, deviceBaud, this.adapterBaud, this.engine.frequency) : null;
      // Backspace, tab, line feed, carriage return and escape pass through, as the terminal handles them.
      const shown = got !== null && ([8, 9, 10, 13, 27].includes(got) || (got >= 32 && got < 127));
      this.emit({ type: 'serial', port: 'uart-adapter', text: shown ? String.fromCharCode(got) : '·', at: this.engine.millis() });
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
    // As a UTF-8 terminal does: a character outside ASCII goes out as two to four bytes.
    const bytes = [...new TextEncoder().encode(text)]
      .map((b) => receive(b, this.adapterBaud, deviceBaud, this.engine.frequency))
      .filter((b): b is number => b !== null);
    this.engine.writeRx?.(bytes);
  }

  /** The console UART's logic high on this Board. */
  private get boardVolts(): number {
    return this.board.ioVolts ?? 3.3;
  }

  /** The Uno's D13 pin and LED are the same signal. Keep the prior level just outside the capture window. */
  onLed(on: boolean, cycle: number): void {
    this.ledEdges.push({ cycle, level: on ? 1 : 0 });
    const start = cycle - this.engine.frequency * (LED_WINDOW_MS / 1000);
    while (this.ledEdges[1] && (this.ledEdges[1].cycle < start || this.ledEdges.length > MAX_EDGES)) this.ledEdges.shift();
    this.refresh('led');
  }

  /** Re-read the instruments on a pin when its sustained level changes. */
  private refresh(signal: PadSignal): void {
    for (const tool of this.wiring.keys()) {
      if (BENCH_METERS.includes(tool) && (this.lead(tool, 'COM') === signal || this.lead(tool, 'V') === signal)) this.readMeter(tool);
      if (isSampler(tool) && this.lead(tool, 'IN') === signal && this.lead(tool, 'GND') === 'gnd') this.capture(tool);
    }
  }

  /** DC volts between V and COM. Removing either lead clears the previous reading. */
  private readMeter(tool: string, disconnected = false): void {
    const com = this.lead(tool, 'COM');
    const v = this.lead(tool, 'V');
    if (!com || !v) {
      if (disconnected) this.emit({ type: 'meter', tool, volts: null, at: this.engine.millis() });
      return;
    }
    const level = (s: PadSignal) => {
      if (this.restLevel(s) === 0) return 0;
      if (s === 'can-h' || s === 'can-l') return 2.5; // recessive CAN bus
      if (s === 'vcc-5v') return 5;
      if (s === 'vcc-1v8') return 1.8;
      if (s === 'uart-tx' || s === 'uart-rx' || s === 'led') return this.boardVolts;
      return 3.3;
    };
    const floating = com === 'nc' || v === 'nc';
    const volts = !floating && (com === 'gnd' || v === 'gnd') ? level(v) - level(com) : null; // no ground on either lead: nothing to read against
    this.emit({ type: 'meter', tool, volts: volts === null ? null : Math.round(volts * 100) / 100, at: this.engine.millis() });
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
    if (signal === 'led') return this.ledEdges.at(-1)?.level ?? 0;
    return signal === 'gnd' || signal === 'swclk' || signal === 'spi-clk' || signal === 'spi-mosi' || (signal === 'reset' && this.heldInReset) ? 0 : 1;
  }

  /** Capture the cycle-timed pins together. D13 alone needs a longer time base to resolve a blink. */
  private digitalTrace(signals: (PadSignal | null)[], withMeasurements: boolean): Trace {
    const hz = this.engine.frequency;
    const tx = signals.includes('uart-tx');
    const led = signals.includes('led');
    const slow = led && !tx;
    const lastTx = tx ? this.txEdges.at(-1) : undefined;
    // Leave one millisecond of idle after the last TX transition. Apply both window bounds
    // *after* that offset so the trace, edge count and duty cycle cover exactly the same interval.
    const end = lastTx ? lastTx.cycle + Math.round(hz / 1000) : this.engine.cycles();
    const start = slow ? Math.max(0, end - hz * (LED_WINDOW_MS / 1000)) : end - hz * (CAPTURE_MS / 1000);
    const toUs = (cycles: number) => Math.round((cycles / hz) * 1e8) / 100;
    const initial: Partial<Record<PadSignal, Level>> = {};
    const trace: Trace = { durationUs: toUs(Math.max(1, end - start)), lines: {}, initial };
    // With no start bit in the window there is no whole character to decode.
    const decodeFrom = tx ? (this.txStarts.find((cycle) => cycle >= start) ?? Infinity) : start;
    const collect = (signal: PadSignal, history: Edge[], idle: Level) => {
      initial[signal] = history.findLast((e) => e.cycle < start)?.level ?? idle;
      const edges = history.filter((e) => e.cycle >= start && e.cycle <= end);
      trace.lines[signal] = edges.map((e) => ({ us: toUs(e.cycle - start), level: e.level }));
      if (withMeasurements && signals[0] === signal) trace.measurements = measure(edges, hz, start, end, initial[signal], signal === 'uart-tx', decodeFrom);
    };
    if (tx) collect('uart-tx', this.txEdges, 1);
    if (led) collect('led', this.ledEdges, 0);
    return trace;
  }

  /** Every passive instrument uses the same reconstructed bus bursts and capture windows. */
  private busTrace(decoder: Exclude<Decoder, 'uart'>): Trace {
    const CPU_HZ = this.engine.frequency;
    if (decoder === 'i2c') {
      const all = this.engine.i2cBus?.()?.transactions ?? [];
      const last = all.at(-1);
      const burst = last ? all.filter((t) => last.atUs - t.atUs < 5000).slice(-3) : [];
      const waves = i2cWaves(burst, 20);
      return { durationUs: Math.max(200, waves.endUs + 20), lines: { 'i2c-sda': waves.sda, 'i2c-scl': waves.scl } };
    }
    if (decoder === 'wiegand') {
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
      return { durationUs: ((endCycle - startCycle) / CPU_HZ) * 1e6, lines: { 'wiegand-d0': d0.filter(inFrame).map(toUs), 'wiegand-d1': d1.filter(inFrame).map(toUs) } };
    }
    const burst = this.spiTransactions.slice(-2);
    const waves = spiWaves(burst, 10);
    const shortened = burst.flatMap(({ mosi, total }, i) => total > mosi.length ? [{ transaction: i + 1, shown: mosi.length, total }] : []);
    return { durationUs: Math.max(100, waves.endUs + 10), lines: { 'spi-cs': waves.cs, 'spi-clk': waves.clk, 'spi-mosi': waves.mosi, 'spi-miso': waves.miso }, shortened };
  }

  /** A single-ended probe cannot read a floating input or a differential CAN pair. */
  private sample(tool: Sampler): void {
    const signal = this.lead(tool, 'IN');
    const at = this.engine.millis();
    if (this.lead(tool, 'GND') !== 'gnd' || !signal || signal === 'nc' || signal === 'can-h' || signal === 'can-l') {
      this.emit({ type: 'sample', tool, at, level: null, rises: 0, durationUs: 0 });
      return;
    }
    const decoder = source(signal);
    const trace = decoder && decoder !== 'uart' ? this.busTrace(decoder) : this.digitalTrace([signal], false);
    const edges = trace.lines[signal] ?? [];
    const rises = edges.reduce((sum, e) => sum + e.level, 0);
    const level = edges.at(-1)?.level ?? this.restLevel(signal);
    this.emit({ type: 'sample', tool, level, rises, durationUs: trace.durationUs, at });
  }

  /** Comparing record identities also detects a new, identical burst after a rolling buffer fills. */
  private latest(signal: PadSignal): object | undefined {
    switch (signal) {
      case 'uart-tx': return this.txEdges.at(-1);
      case 'led': return this.ledEdges.at(-1);
      case 'wiegand-d0': return this.wiegandEdges[0].at(-1);
      case 'wiegand-d1': return this.wiegandEdges[1].at(-1);
      case 'i2c-sda':
      case 'i2c-scl': return this.engine.i2cBus?.()?.transactions.at(-1);
      case 'spi-mosi': return this.spiTransactions.findLast((tx) => tx.mosi.some((byte) => byte !== 0));
      case 'spi-miso': return this.spiTransactions.findLast((tx) => tx.miso.some((byte) => byte !== 0xff));
      case 'spi-cs':
      case 'spi-clk': return this.spiTransactions.at(-1);
    }
  }

  /** Rewiring, choosing a protocol or enabling follow starts a new observation period.
   * Older activity remains available through a manual capture. */
  private watch(tool: string): void {
    this.watching.delete(tool);
    if (this.lead(tool, 'GND') !== 'gnd' || (tool === 'logic-analyzer' && !this.follow)) return;
    const pins = new Map<PadSignal, object | undefined>();
    for (const lead of isSampler(tool) ? ['IN'] : ANALYZER_CHANNELS) {
      const signal = this.lead(tool, lead);
      if (!signal) continue;
      const decoder = source(signal);
      if (decoder && (isSampler(tool) || decoder === this.decoder)) pins.set(signal, this.latest(signal));
    }
    if (pins.size) this.watching.set(tool, pins);
  }

  /** Coalesce bursts on the bench clock, even with the target CPU held in reset by an external tool. */
  advance(ms: number): void {
    if (!this.watching.size) return;
    this.refreshMs += ms;
    if (this.refreshMs < REFRESH_MS) return;
    this.refreshMs = 0;
    for (const [tool, pins] of this.watching) {
      for (const [signal, previous] of pins) {
        const latest = this.latest(signal);
        if (latest && latest !== previous) {
          this.capture(tool);
          break;
        }
      }
    }
  }

  /** Capture every connected channel, decoding only the channels specified for the selected protocol. */
  capture(tool: string): void {
    if (!this.supports(tool)) return;
    const pins = this.watching.get(tool);
    if (pins) for (const signal of pins.keys()) pins.set(signal, this.latest(signal));
    if (isSampler(tool)) return this.sample(tool);
    if (tool !== 'logic-analyzer') return;
    const grounded = this.lead(tool, 'GND') === 'gnd';
    const signals = ANALYZER_CHANNELS.map((ch) => this.lead(tool, ch));
    const pads = ANALYZER_CHANNELS.map((ch) => this.wiring.get(tool)?.get(ch) ?? null);
    const { durationUs, lines, initial, measurements, shortened } = this.decoder === 'uart' ? this.digitalTrace(signals, grounded) : this.busTrace(this.decoder);
    let annotations: Annotation[] = [];

    // Without a shared ground nothing is measured: every channel reads flat.
    const channels = ANALYZER_CHANNELS.map((lead, i) => {
      const signal = signals[i] ?? null;
      const idle = grounded && signal ? (initial?.[signal] ?? this.restLevel(signal)) : this.restLevel(signal);
      const edges = grounded && signal ? (lines[signal] ?? []) : [];
      return { lead, pad: pads[i] ?? null, idle, edges };
    });
    if (grounded) {
      const ch = (i: number) => channels[i]!;
      if (this.decoder === 'i2c') annotations = decodeI2c(ch(0).edges, ch(1).edges, { sda: ch(0).idle, scl: ch(1).idle });
      if (this.decoder === 'wiegand') annotations = decodeWiegand(ch(0).edges, ch(1).edges);
      if (this.decoder === 'spi') annotations = decodeSpi(ch(0).edges, ch(1).edges, ch(2).edges, ch(3).edges, { cs: ch(0).idle, clk: ch(1).idle, mosi: ch(2).idle, miso: ch(3).idle });
    }
    // Only an analyzer that sees chip select and the clock could have counted the bytes.
    const counted = grounded && this.decoder === 'spi' && signals[0] === 'spi-cs' && signals[1] === 'spi-clk';
    const first = channels[0]!;
    this.emit({
      type: 'capture',
      tool,
      channel: first.pad,
      grounded,
      idle: first.idle,
      durationUs,
      edges: first.edges,
      measurements: measurements ?? null,
      decoder: this.decoder,
      channels,
      annotations,
      decoded: decodedText(annotations),
      ...(counted && shortened?.length ? { shortened } : {}),
      at: this.engine.millis(),
    });
  }
}
