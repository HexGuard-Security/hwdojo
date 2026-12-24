import type { I2cItem, I2cTransaction } from './analyzer.ts';
import type { BenchEvent } from './protocol.ts';

/** One device on an I2C bus, as the controller (the board's processor, or the adapter) drives it. */
export interface I2cDevice {
  readonly address: number;
  /** A START (or repeated START) addressed to this device: true to acknowledge. */
  connect(read: boolean): boolean;
  /** A byte written to the device: true to acknowledge. */
  write(byte: number): boolean;
  /** The next byte the device sends. */
  read(): number;
  stop(): void;
}

/**
 * A 24C02-style EEPROM: 256 bytes, 8-byte pages, at 0x50. A write's first byte sets the address
 * pointer; the bytes after it are stored, wrapping within their page as the real chip does. A
 * read continues from the pointer (a random read is that write without data, then a repeated
 * START for reading). The bytes are kept by the Bench across target resets, like a real chip's.
 */
export class Eeprom24c02 implements I2cDevice {
  readonly address = 0x50;
  static readonly PAGE = 8;
  readonly data: Uint8Array;
  private pointer = 0;
  private expectAddress = false;
  constructor(data: Uint8Array) {
    this.data = data;
  }
  connect(read: boolean): boolean {
    this.expectAddress = !read;
    return true;
  }
  write(byte: number): boolean {
    if (this.expectAddress) {
      this.pointer = byte & 0xff;
      this.expectAddress = false;
      return true;
    }
    this.data[this.pointer] = byte & 0xff;
    const page = this.pointer & ~(Eeprom24c02.PAGE - 1);
    this.pointer = page | ((this.pointer + 1) & (Eeprom24c02.PAGE - 1));
    return true;
  }
  read(): number {
    const v = this.data[this.pointer] ?? 0xff;
    this.pointer = (this.pointer + 1) & 0xff;
    return v;
  }
  stop(): void {
    this.expectAddress = false;
  }
}

/**
 * The bus between the board's processor and its I2C devices. It routes each transaction to the
 * addressed device and writes down what happened in the notation a bus sniffer uses, so the I2C
 * adapter's sniff mode can show the processor's own traffic.
 */
export class I2cBus {
  readonly devices: I2cDevice[];
  private current: I2cDevice | null = null;
  private line: string[] = [];
  /** Finished transactions, oldest first (at most 64). */
  readonly log: string[] = [];
  /** How many transactions have finished, counting those the log no longer holds. */
  finished = 0;
  /** The same transactions with their timing, for the logic analyzer (the latest 32). */
  readonly transactions: I2cTransaction[] = [];
  /** The board's time in microseconds (set by the Bench; transactions are stamped with it). */
  time: () => number = () => 0;
  private items: I2cItem[] = [];
  private startedAt = 0;
  constructor(devices: I2cDevice[]) {
    this.devices = devices;
  }
  private hex = (b: number) => `0x${b.toString(16).padStart(2, '0')}`;
  start(repeated: boolean): void {
    this.line.push(repeated ? 'Sr' : 'S');
    if (!repeated || this.items.length === 0) this.startedAt = this.time();
    this.items.push({ kind: repeated ? 'restart' : 'start' });
  }
  connect(address: number, read: boolean): boolean {
    this.current = this.devices.find((d) => d.address === address) ?? null;
    const ack = this.current?.connect(read) ?? false;
    this.line.push(`${this.hex(address)} ${read ? 'R' : 'W'} ${ack ? 'ACK' : 'NACK'}`);
    this.items.push({ kind: 'byte', value: ((address << 1) | (read ? 1 : 0)) & 0xff, ack });
    return ack;
  }
  write(byte: number): boolean {
    const ack = this.current?.write(byte) ?? false;
    this.line.push(`${this.hex(byte)} ${ack ? 'ACK' : 'NACK'}`);
    this.items.push({ kind: 'byte', value: byte & 0xff, ack });
    return ack;
  }
  read(more: boolean): number {
    const v = this.current?.read() ?? 0xff;
    this.line.push(`${this.hex(v)} ${more ? 'ACK' : 'NACK'}`);
    this.items.push({ kind: 'byte', value: v & 0xff, ack: more });
    return v;
  }
  stop(): void {
    this.current?.stop();
    this.current = null;
    this.line.push('P');
    this.log.push(this.line.join(' '));
    if (this.log.length > 64) this.log.shift();
    this.finished++;
    this.line = [];
    this.items.push({ kind: 'stop' });
    this.transactions.push({ atUs: this.startedAt, items: this.items });
    if (this.transactions.length > 32) this.transactions.shift();
    this.items = [];
  }
}

/** How many transactions sniff prints at most. */
const SNIFF_LINES = 8;

const HELP = [
  'Commands (i2c-tools style; this adapter is bus 1):',
  '  i2cdetect -y 1                       scan the bus for devices',
  '  i2cdump -y 1 <address>               read a device\'s 256 registers',
  '  i2cget -y 1 <address> <register>     read one register',
  '  i2cset -y 1 <address> <register> <value>   write one register',
  '  sniff                                show the latest bus traffic since the adapter was wired',
].join('\n');

/** How many arguments each command takes besides -y, the bus number included. */
const ARGUMENTS: Record<string, number> = { i2cdetect: 1, i2cdump: 2, i2cget: 3, i2cset: 4 };

/** The first argument this adapter doesn't support: any option (-y is already removed), or an extra argument other than byte mode, b. */
function unsupported(cmd: string, args: string[]): string | undefined {
  const count = ARGUMENTS[cmd]!;
  return args.find((a, i) => a.startsWith('-') || i > count || (i === count && (a !== 'b' || cmd === 'i2cdetect')));
}

const num = (s: string | undefined): number | null => {
  if (!s) return null;
  const n = /^0x[0-9a-f]+$/i.test(s) ? Number.parseInt(s, 16) : /^\d+$/.test(s) ? Number.parseInt(s, 10) : Number.NaN;
  return Number.isInteger(n) && n >= 0 && n <= 0xff ? n : null;
};

/**
 * A USB I2C adapter (Bus Pirate or a Linux board running i2c-tools): with GND, SDA and SCL on the
 * bus it scans, reads and writes devices, and sniffs the traffic the board's own processor makes.
 */
export class I2cAdapter {
  private readonly tool: string;
  private readonly bus: () => I2cBus | null;
  private readonly devices: () => I2cDevice[];
  private readonly wiredOk: () => boolean;
  private readonly emit: (e: BenchEvent) => void;
  private readonly millis: () => number;
  /** The bus's count of finished transactions when the adapter was last wired: sniff shows what came after. */
  private sniffFrom = 0;

  constructor(opts: { tool: string; bus: () => I2cBus | null; devices: () => I2cDevice[]; wiredOk: () => boolean; emit: (e: BenchEvent) => void; millis: () => number }) {
    this.tool = opts.tool;
    this.bus = opts.bus;
    this.devices = opts.devices;
    this.wiredOk = opts.wiredOk;
    this.emit = opts.emit;
    this.millis = opts.millis;
  }

  private say(text: string): void {
    this.emit({ type: 'serial', port: this.tool, text: text.endsWith('\n') ? text : `${text}\n`, at: this.millis() });
  }

  /** The adapter's leads moved: sniffing starts again from now. */
  wiringChanged(): void {
    this.sniffFrom = this.bus()?.finished ?? 0;
  }

  private device(address: number): I2cDevice | null {
    return this.devices().find((d) => d.address === address) ?? null;
  }

  /** One register read through the device's protocol: set the pointer, then read a byte. */
  private readRegister(d: I2cDevice, register: number): number {
    d.connect(false);
    d.write(register);
    d.connect(true);
    const v = d.read();
    d.stop();
    return v;
  }

  command(line: string): void {
    const words = line.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return;
    this.say(`$ ${line.trim()}`);
    const [cmd = '', ...rest] = words;
    if (cmd === 'help') return this.say(HELP);
    if (cmd === 'sniff') return this.sniff();
    if (!Object.hasOwn(ARGUMENTS, cmd)) return this.say(`${cmd}: command not found (try help)`);
    const args = rest.filter((a) => a !== '-y');
    const extra = unsupported(cmd, args);
    if (extra) return this.say(`Error: ${extra} is not available: this Bench adapter can only scan the whole bus and read or write one byte at a time (try help)`);
    if (args[0] !== '1') return this.say(`Error: give the bus number: ${cmd} -y 1 …`);
    // Nothing answers without a shared ground and both lines.
    const wired = this.wiredOk();

    if (cmd === 'i2cdetect') {
      const found = wired ? this.devices().map((d) => d.address) : [];
      const rows = ['     0  1  2  3  4  5  6  7  8  9  a  b  c  d  e  f'];
      for (let r = 0; r < 8; r++) {
        const cells: string[] = [];
        for (let c = 0; c < 16; c++) {
          const a = r * 16 + c;
          cells.push(a < 0x03 || a > 0x77 ? '  ' : found.includes(a) ? a.toString(16).padStart(2, '0') : '--');
        }
        rows.push(`${(r * 16).toString(16).padStart(2, '0')}: ${cells.join(' ')}`);
      }
      return this.say(rows.join('\n'));
    }

    const address = num(args[1]);
    if (address === null || address > 0x77) return this.say(`Error: give a device address such as 0x50`);
    const d = wired ? this.device(address) : null;
    if (!d) return this.say(`Error: no device answers at 0x${address.toString(16).padStart(2, '0')} (check the wiring, then i2cdetect -y 1)`);

    if (cmd === 'i2cdump') {
      const rows = ['     0  1  2  3  4  5  6  7  8  9  a  b  c  d  e  f    0123456789abcdef'];
      for (let r = 0; r < 16; r++) {
        const bytes = Array.from({ length: 16 }, (_, c) => this.readRegister(d, r * 16 + c));
        const ascii = bytes.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');
        rows.push(`${(r * 16).toString(16).padStart(2, '0')}: ${bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ')}    ${ascii}`);
      }
      return this.say(rows.join('\n'));
    }
    const register = num(args[2]);
    if (register === null) return this.say(`usage: ${cmd} -y 1 <address> <register>${cmd === 'i2cset' ? ' <value>' : ''}`);
    if (cmd === 'i2cget') return this.say(`0x${this.readRegister(d, register).toString(16).padStart(2, '0')}`);
    const value = num(args[3]);
    if (value === null) return this.say('usage: i2cset -y 1 <address> <register> <value> (a byte, such as 0x02)');
    d.connect(false);
    d.write(register);
    d.write(value);
    d.stop();
    this.emit({ type: 'write', tool: this.tool, kind: 'memory', address: register, size: 1, file: null, verified: this.readRegister(d, register) === value, at: this.millis() });
  }

  private sniff(): void {
    if (!this.wiredOk()) return this.say('Error: nothing to sniff: wire GND, SDA and SCL to the bus first');
    const bus = this.bus();
    // The log's first entry is transaction number finished - log.length; older ones are gone.
    const seen = bus ? bus.log.slice(Math.max(0, this.sniffFrom - (bus.finished - bus.log.length))) : [];
    if (!seen.length) return this.say('No traffic yet. Devices usually talk at boot or every few seconds: wait, then sniff again.');
    const shown = seen.slice(-SNIFF_LINES);
    // Counted by the bus, not the log, which forgets the oldest.
    const total = bus ? bus.finished - this.sniffFrom : 0;
    const partial = total > shown.length ? [`Showing the latest ${shown.length} of ${total} transactions since the adapter was wired`] : [];
    this.say(['S start, Sr repeated start, P stop; addresses are 7-bit; ACK/NACK after each byte', ...partial, ...shown].join('\n'));
  }
}
