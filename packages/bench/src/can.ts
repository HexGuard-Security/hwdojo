import type { BenchEvent } from './protocol.ts';

/** A classic CAN frame: an 11-bit ID and 0 to 8 data bytes. `at` is the Board's time in ms. */
export interface CanFrame {
  id: number;
  data: number[];
  at: number;
}

/** Something on the bus that hears every frame another node sends. */
export interface CanNode {
  receive(frame: CanFrame): void;
}

/**
 * The bus between the Board's CAN controller, the Board's other node (a gateway that polls it) and
 * the Learner's adapter. Its bitrate is whatever the Board's controller was configured for when it
 * went on the bus; a node at a different bitrate hears only errors. Frames are kept (the latest 512)
 * so the adapter can show what passed while it was listening.
 */
export class CanBus {
  bitrate = 0;
  private readonly nodes = new Set<CanNode>();
  readonly log: CanFrame[] = [];
  /** The Board's time in ms (set by the Bench). */
  time: () => number = () => 0;

  attach(node: CanNode): void {
    this.nodes.add(node);
  }

  detach(node: CanNode): void {
    this.nodes.delete(node);
  }

  send(from: CanNode | null, id: number, data: number[]): CanFrame {
    const frame = { id: id & 0x7ff, data: data.slice(0, 8).map((b) => b & 0xff), at: this.time() };
    this.log.push(frame);
    if (this.log.length > 512) this.log.shift();
    for (const node of this.nodes) if (node !== from) node.receive(frame);
    return frame;
  }
}

// MCP2515 registers and bits used here.
const CANSTAT = 0x0e;
const CANCTRL = 0x0f;
const CNF3 = 0x28;
const CNF2 = 0x29;
const CNF1 = 0x2a;
const CANINTF = 0x2c;
const EFLG = 0x2d;
const TXB = [0x30, 0x40, 0x50] as const;
const RXB = [0x60, 0x70] as const;
const MODE_NORMAL = 0;

const Op = { Idle: 0, ReadAddr: 1, Read: 2, WriteAddr: 3, Write: 4, ModifyAddr: 5, ModifyMask: 6, ModifyData: 7, Status: 8, RxStatus: 9, LoadTx: 10, ReadRx: 11, Done: 12 } as const;
type Op = (typeof Op)[keyof typeof Op];

/**
 * An MCP2515 stand-alone CAN controller as its SPI instructions see it (the firmware's view): RESET,
 * READ, WRITE, BIT MODIFY, READ STATUS, RX STATUS, LOAD TX BUFFER, RTS and READ RX BUFFER over a
 * 128-byte register map. Three transmit buffers and two receive buffers; every frame is accepted
 * (no filters); configuration and normal modes. Not cycle-accurate: a requested frame goes on the bus
 * when chip select rises. The bitrate comes from CNF1–CNF3 with a 16 MHz crystal, as on most
 * breakout boards.
 */
export class Mcp2515 implements CanNode {
  static readonly OSC_HZ = 16_000_000;
  readonly regs = new Uint8Array(128);
  private op: Op = Op.Idle;
  private addr = 0;
  private mask = 0;
  /** RX buffers read with READ RX BUFFER: their flag clears when CS rises. */
  private clearOnRelease = 0;
  private readonly bus: CanBus;

  constructor(bus: CanBus) {
    this.bus = bus;
    this.reset();
    bus.attach(this);
  }

  reset(): void {
    this.regs.fill(0);
    this.regs[CANCTRL] = 0x87;
    this.regs[CANSTAT] = 0x80;
  }

  private get mode(): number {
    return (this.regs[CANSTAT] ?? 0) >> 5;
  }

  /** The bitrate CNF1–CNF3 describe: Fosc / (2 × (BRP + 1) × time quanta per bit). */
  bitrate(): number {
    const brp = (this.regs[CNF1] ?? 0) & 0x3f;
    const prseg = (this.regs[CNF2] ?? 0) & 0x07;
    const phseg1 = ((this.regs[CNF2] ?? 0) >> 3) & 0x07;
    const phseg2 = (this.regs[CNF3] ?? 0) & 0x07;
    const tq = 1 + (prseg + 1) + (phseg1 + 1) + (phseg2 + 1);
    return Math.round(Mcp2515.OSC_HZ / (2 * (brp + 1) * tq));
  }

  select(on: boolean): void {
    if (on) {
      this.op = Op.Idle;
      return;
    }
    // CS high ends the instruction: read RX buffers are freed, requested frames are sent.
    if (this.clearOnRelease) this.regs[CANINTF] = (this.regs[CANINTF] ?? 0) & ~this.clearOnRelease;
    this.clearOnRelease = 0;
    this.op = Op.Idle;
    this.transmitRequested();
  }

  transfer(out: number): number {
    const b = out & 0xff;
    switch (this.op) {
      case Op.Idle:
        return this.instruction(b);
      case Op.ReadAddr:
        this.addr = b & 0x7f;
        this.op = Op.Read;
        return 0;
      case Op.Read: {
        const v = this.regs[this.addr] ?? 0;
        this.addr = (this.addr + 1) & 0x7f;
        return v;
      }
      case Op.WriteAddr:
        this.addr = b & 0x7f;
        this.op = Op.Write;
        return 0;
      case Op.Write:
      case Op.LoadTx:
        this.write(this.addr, b);
        this.addr = (this.addr + 1) & 0x7f;
        return 0;
      case Op.ModifyAddr:
        this.addr = b & 0x7f;
        this.op = Op.ModifyMask;
        return 0;
      case Op.ModifyMask:
        this.mask = b;
        this.op = Op.ModifyData;
        return 0;
      case Op.ModifyData:
        this.write(this.addr, ((this.regs[this.addr] ?? 0) & ~this.mask) | (b & this.mask));
        this.op = Op.Done;
        return 0;
      case Op.Status:
      case Op.RxStatus:
        return this.op === Op.Status ? this.status() : this.rxStatus();
      case Op.ReadRx: {
        const v = this.regs[this.addr] ?? 0;
        this.addr = (this.addr + 1) & 0x7f;
        return v;
      }
      default:
        return 0;
    }
  }

  private instruction(b: number): number {
    if (b === 0xc0) {
      this.reset();
      this.op = Op.Done;
    } else if (b === 0x03) this.op = Op.ReadAddr;
    else if (b === 0x02) this.op = Op.WriteAddr;
    else if (b === 0x05) this.op = Op.ModifyAddr;
    else if (b === 0xa0) this.op = Op.Status;
    else if (b === 0xb0) this.op = Op.RxStatus;
    else if ((b & 0xf8) === 0x40) {
      // LOAD TX BUFFER: 0x40/0x42/0x44 start at TXBnSIDH, 0x41/0x43/0x45 at TXBnD0.
      const n = (b >> 1) & 0x03;
      const base = TXB[n] ?? TXB[0];
      this.addr = base + (b & 1 ? 6 : 1);
      this.op = Op.LoadTx;
    } else if ((b & 0xf8) === 0x80) {
      // RTS: bits 0–2 request TXB0–TXB2.
      for (let n = 0; n < 3; n++) if (b & (1 << n)) this.regs[TXB[n] ?? 0] = (this.regs[TXB[n] ?? 0] ?? 0) | 0x08;
      this.op = Op.Done;
    } else if ((b & 0xf9) === 0x90) {
      // READ RX BUFFER: 0x90/0x92 RXB0 (SIDH / D0), 0x94/0x96 RXB1.
      const n = (b >> 2) & 1;
      this.addr = (RXB[n] ?? RXB[0]) + (b & 2 ? 6 : 1);
      this.clearOnRelease |= 1 << n;
      this.op = Op.ReadRx;
    } else this.op = Op.Done;
    return 0;
  }

  private write(addr: number, value: number): void {
    if (addr === CANSTAT) return; // read-only
    this.regs[addr] = value & 0xff;
    if (addr === CANCTRL) {
      // REQOP takes effect at once: CANSTAT's OPMOD follows. Normal mode puts the node on the bus.
      const mode = (value >> 5) & 0x07;
      this.regs[CANSTAT] = ((this.regs[CANSTAT] ?? 0) & 0x1f) | (mode << 5);
      if (mode === MODE_NORMAL) this.bus.bitrate = this.bitrate();
    }
  }

  private transmitRequested(): void {
    if (this.mode !== MODE_NORMAL) return;
    for (let n = 0; n < 3; n++) {
      const base = TXB[n] ?? 0;
      if (!((this.regs[base] ?? 0) & 0x08)) continue;
      const id = ((this.regs[base + 1] ?? 0) << 3) | ((this.regs[base + 2] ?? 0) >> 5);
      const dlc = Math.min(8, (this.regs[base + 5] ?? 0) & 0x0f);
      const data = Array.from(this.regs.subarray(base + 6, base + 6 + dlc));
      this.regs[base] = (this.regs[base] ?? 0) & ~0x08;
      this.regs[CANINTF] = (this.regs[CANINTF] ?? 0) | (0x04 << n); // TXnIF
      this.bus.send(this, id, data);
    }
  }

  receive(frame: CanFrame): void {
    if (this.mode !== MODE_NORMAL) return;
    const intf = this.regs[CANINTF] ?? 0;
    const n = !(intf & 0x01) ? 0 : !(intf & 0x02) ? 1 : null;
    if (n === null) {
      this.regs[EFLG] = (this.regs[EFLG] ?? 0) | 0x40; // RX0OVR: both buffers full
      return;
    }
    const base = RXB[n] ?? 0;
    this.regs[base + 1] = (frame.id >> 3) & 0xff;
    this.regs[base + 2] = (frame.id & 0x07) << 5;
    this.regs[base + 5] = frame.data.length;
    for (let i = 0; i < 8; i++) this.regs[base + 6 + i] = frame.data[i] ?? 0;
    this.regs[CANINTF] = intf | (1 << n);
  }

  /** READ STATUS: RX0IF, RX1IF, TXB0REQ, TX0IF, TXB1REQ, TX1IF, TXB2REQ, TX2IF. */
  private status(): number {
    const intf = this.regs[CANINTF] ?? 0;
    const req = (n: number) => ((this.regs[TXB[n] ?? 0] ?? 0) & 0x08 ? 1 : 0);
    return (intf & 1) | (intf & 2) | (req(0) << 2) | ((intf >> 2) & 1) << 3 | (req(1) << 4) | ((intf >> 3) & 1) << 5 | (req(2) << 6) | ((intf >> 4) & 1) << 7;
  }

  /** RX STATUS: which buffers hold a message (bits 6–7), standard data frames only. */
  private rxStatus(): number {
    const intf = this.regs[CANINTF] ?? 0;
    return ((intf & 1) << 6) | ((intf & 2) << 6);
  }
}

/**
 * The Board's other node: a gateway that asks the sensor node for its serial number with the
 * vendor's configuration request (ID 0x6A0, sub-command 0x01) every second of Board time. It's what a
 * Learner watches to learn the request format.
 */
export class Gateway implements CanNode {
  static readonly REQUEST_ID = 0x6a0;
  static readonly PERIOD_MS = 1000;
  private readonly bus: CanBus;
  private next = 600;
  constructor(bus: CanBus) {
    this.bus = bus;
    bus.attach(this);
  }
  receive(): void {}
  /** Called as Board time passes. Polls only once the sensor node is on the bus. */
  tick(now: number): void {
    if (!this.bus.bitrate || now < this.next) return;
    this.next = now + Gateway.PERIOD_MS;
    this.bus.send(this, Gateway.REQUEST_ID, [0x01]);
  }
}

const HELP = [
  'Commands (Linux SocketCAN with can-utils; the adapter is can0):',
  '  ip link set can0 up type can bitrate <rate>   bring the interface up at a bitrate',
  '  ip link set can0 down                         take it down (to change the bitrate)',
  '  ip -details link show can0                    state, bitrate and error counters',
  '  candump can0[,<id>:<mask>] [-n <count>]       show frames as they arrive, until you type stop',
  '  stop                                          stop candump',
  '  cansend can0 <id>#<data>                      send a frame, e.g. cansend can0 123#DEADBEEF',
].join('\n');

const hex = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, '0');

/**
 * A USB-CAN adapter (CANable-style, driven with SocketCAN and can-utils). It hears and sends frames
 * only when it's up at the bus's bitrate with CANH, CANL and GND on the right pads; otherwise every
 * frame on the bus is an error to it, its error counters climb and it goes error-passive, as a real
 * controller does.
 */
export class CanAdapter implements CanNode {
  private readonly tool: string;
  private readonly bus: () => CanBus | null;
  private readonly wiring: () => 'ok' | 'swapped' | 'open';
  private readonly emit: (e: BenchEvent) => void;
  private readonly millis: () => number;
  private up = false;
  /** Off the bus because of its own send errors, until it's restarted or taken down. */
  private busOff = false;
  private rate = 0;
  private rxErrors = 0;
  private txErrors = 0;
  private dump: { id: number; mask: number; left: number } | null = null;
  private attachedTo: CanBus | null = null;

  constructor(opts: { tool: string; bus: () => CanBus | null; wiring: () => 'ok' | 'swapped' | 'open'; emit: (e: BenchEvent) => void; millis: () => number }) {
    this.tool = opts.tool;
    this.bus = opts.bus;
    this.wiring = opts.wiring;
    this.emit = opts.emit;
    this.millis = opts.millis;
  }

  private say(text: string): void {
    this.emit({ type: 'serial', port: this.tool, text: text.endsWith('\n') ? text : `${text}\n`, at: this.millis() });
  }

  /** The Board was rebuilt or the adapter rewired: listen on the current bus. */
  retarget(): void {
    const bus = this.bus();
    if (bus === this.attachedTo) return;
    this.attachedTo?.detach(this);
    bus?.attach(this);
    this.attachedTo = bus;
  }

  /** Hears the frame cleanly: up, at the bus's bitrate, wired right. */
  private hears(): boolean {
    const bus = this.bus();
    return this.up && !!bus && bus.bitrate === this.rate && this.wiring() === 'ok';
  }

  private get state(): string {
    if (this.busOff) return 'BUS-OFF';
    if (!this.up) return 'STOPPED';
    const worst = Math.max(this.rxErrors, this.txErrors);
    return worst >= 128 ? 'ERROR-PASSIVE' : worst >= 96 ? 'ERROR-WARNING' : 'ERROR-ACTIVE';
  }

  receive(frame: CanFrame): void {
    if (!this.up || this.wiring() === 'open') return;
    if (!this.hears()) {
      // Every bit-level error destroys the frame and its sender retries it at once, so one frame
      // costs several errors: the counter climbs fast, as on a real bus.
      this.rxErrors = Math.min(255, this.rxErrors + 32);
      return;
    }
    this.rxErrors = Math.max(0, this.rxErrors - 1);
    const d = this.dump;
    if (!d || (frame.id & d.mask) !== (d.id & d.mask)) return;
    this.say(`  can0  ${hex(frame.id, 3)}   [${frame.data.length}]  ${frame.data.map((b) => hex(b, 2)).join(' ')}`.trimEnd());
    d.left -= 1;
    if (d.left === 0) this.dump = null;
  }

  command(line: string): void {
    const text = line.trim();
    if (!text) return;
    this.say(`$ ${text}`);
    const words = text.split(/\s+/);
    const [cmd] = words;
    // candump keeps printing while other commands run (as in a second terminal), until stopped or replaced.
    if (this.dump && (cmd === 'stop' || cmd === 'candump' || /^ip link set can0 down/.test(text))) {
      this.dump = null;
      this.say('^C');
    }
    if (cmd === 'stop') return;
    if (cmd === 'help') return this.say(HELP);
    if (cmd === 'ip') return this.ip(words.slice(1));
    if (cmd === 'candump') return this.candump(words.slice(1));
    if (cmd === 'cansend') return this.cansend(words.slice(1));
    return this.say(`${cmd}: command not found (try help)`);
  }

  private ip(args: string[]): void {
    const a = args.join(' ');
    if (/^-d(etails)? link show can0$/.test(a) || a === 'link show can0') {
      const flags = this.up ? '<NOARP,UP,LOWER_UP,ECHO>' : '<NOARP,ECHO>';
      const lines = [`3: can0: ${flags} mtu 16 qdisc pfifo_fast state ${this.up ? 'UP' : 'DOWN'} mode DEFAULT group default qlen 10`, '    link/can'];
      if (a.startsWith('-d')) {
        lines.push(`    can state ${this.state} (berr-counter tx ${this.txErrors} rx ${this.rxErrors}) restart-ms 0`);
        if (this.rate) lines.push(`\t  bitrate ${this.rate} sample-point 0.875`);
      }
      return this.say(lines.join('\n'));
    }
    const m = /^link set can0 (up|down)(?: type can bitrate (\d+))?$/.exec(a) ?? /^link set can0 type can bitrate (\d+)$/.exec(a);
    if (!m) return this.say('Usage: ip link set can0 up type can bitrate <rate> | ip link set can0 down | ip -details link show can0');
    if (m[1] === 'down') {
      this.up = false;
      this.busOff = false;
      this.rxErrors = 0;
      this.txErrors = 0;
      return;
    }
    const rate = Number(m[1] === 'up' ? m[2] : m[1]);
    if (m[1] !== 'up' || m[2]) {
      if (this.up && m[1] !== 'up') return this.say('RTNETLINK answers: Device or resource busy');
      if (!Number.isInteger(rate) || rate < 10_000 || rate > 1_000_000) return this.say(`RTNETLINK answers: Invalid argument (bitrate ${m[2] ?? m[1]})`);
      // Coming up at the bitrate it already has changes nothing, so only a new one is refused.
      if (this.up && rate !== this.rate) return this.say('RTNETLINK answers: Device or resource busy');
      this.rate = rate;
    }
    if (m[1] === 'up') {
      if (!this.rate) return this.say('RTNETLINK answers: Invalid argument (set a bitrate first: type can bitrate <rate>)');
      // Starting the controller, after bus-off too, clears its counters; if already up it keeps them.
      if (!this.up) {
        this.rxErrors = 0;
        this.txErrors = 0;
      }
      this.up = true;
      this.busOff = false;
      this.retarget();
    }
  }

  private candump(args: string[]): void {
    const n = args.indexOf('-n');
    const count = n >= 0 ? Number(args[n + 1]) : 0;
    // What's left without -n and its count should be the interface alone.
    const rest = args.filter((_, i) => n < 0 || (i !== n && i !== n + 1));
    const at = rest.findIndex((x) => x.startsWith('can0'));
    const iface = rest[at];
    const extra = rest.find((x, i) => i !== at && (iface || x.startsWith('-')));
    if (extra) return this.say(`Error: ${extra} is not available: this Bench adapter can only dump can0, with one filter and -n <count> (try help)`);
    if (!iface) return this.say('Usage: candump can0[,<id>:<mask>] [-n <count>]');
    if (!this.up) return this.say('read: Network is down (bring can0 up first)');
    let id = 0;
    let mask = 0;
    const filter = /^can0,([0-9a-f]{1,3}):([0-9a-f]{1,3})$/i.exec(iface);
    if (iface !== 'can0' && !filter) return this.say('candump: filters look like can0,6A0:7FF');
    if (filter) {
      id = Number.parseInt(filter[1] ?? '0', 16);
      mask = Number.parseInt(filter[2] ?? '0', 16);
    }
    if (n >= 0 && (!Number.isInteger(count) || count < 1 || count > 1000)) return this.say('candump: -n takes a count from 1 to 1000');
    this.dump = { id, mask, left: count || Number.POSITIVE_INFINITY };
  }

  private cansend(args: string[]): void {
    const m = args[0] === 'can0' ? /^([0-9a-f]{1,3})#((?:[0-9a-f]{2}){0,8})$/i.exec(args[1] ?? '') : null;
    if (!m) return this.say('Usage: cansend can0 <id>#<data>, with a 3-digit hex ID and up to 8 hex bytes, e.g. 6A0#01');
    if (args[2]) return this.say(`Error: ${args[2]} is not available: this Bench adapter can only send one frame at a time (try help)`);
    const id = Number.parseInt(m[1] ?? '0', 16);
    if (id > 0x7ff) return this.say('cansend: standard IDs go up to 7FF');
    if (!this.up) return this.say('write: Network is down (bring can0 up first)');
    const data = (m[2] ?? '').match(/../g)?.map((h) => Number.parseInt(h, 16)) ?? [];
    const bus = this.bus();
    // Nobody acknowledges a frame sent at the wrong bitrate or onto the wrong wires: it never arrives.
    if (!bus || !this.hears()) {
      this.txErrors = Math.min(256, this.txErrors + 8);
      if (this.txErrors >= 256) {
        this.up = false;
        this.busOff = true;
        this.say('write: Network is down (the adapter went bus-off)');
      }
      return;
    }
    this.txErrors = Math.max(0, this.txErrors - 1);
    bus.send(this, id, data);
  }
}
