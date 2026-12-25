import type { BenchEvent } from './protocol.ts';

/** The SPI side of a flash chip: select it, then one byte out and one byte back per transfer. */
export interface SpiChip {
  select(on: boolean): void;
  transfer(out: number): number;
  /** Bytes the chip holds. */
  readonly size: number;
}

/** What flashrom knows about the chips this Bench has, by JEDEC ID. */
const CHIPS: Record<string, { vendor: string; name: string }> = {
  ef4015: { vendor: 'Winbond', name: 'W25Q16.V' },
  ef4016: { vendor: 'Winbond', name: 'W25Q32.V' },
  ef4017: { vendor: 'Winbond', name: 'W25Q64.V' },
};

const HELP = [
  'Commands (flashrom style; the programmer is ch341a_spi):',
  '  flashrom -p ch341a_spi              detect the chip on the clip',
  '  flashrom -p ch341a_spi -r <file>    read the whole chip into a file (see Downloads)',
  '  sha256sum <file> [file …]           fingerprint files, to compare two reads',
].join('\n');

/** The flashrom options this programmer takes, each followed by a value. -c picks a chip definition; it's accepted and ignored. */
const OPTIONS = ['-p', '-r', '-c'];

/** The first option this programmer doesn't have, skipping the values of those it does. */
function unsupported(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (OPTIONS.includes(args[i]!)) i += 1;
    else if (args[i]!.startsWith('-')) return args[i];
  }
  return undefined;
}

/** The first word that is neither an option nor an option's value, or the first option given again. An option right after another is never its value. */
function extra(args: string[]): string | undefined {
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    if (!OPTIONS.includes(word) || seen.has(word)) return word;
    seen.add(word);
    if (!OPTIONS.includes(args[i + 1] ?? '')) i += 1;
  }
  return undefined;
}

/**
 * A CH341A-style SPI flash programmer on an SOIC-8 test clip, modelled at the command level: it
 * talks to the chip only with all six clip leads on the right pins, sending real SPI commands
 * (0x9F JEDEC ID, 0x03 read). Its power reaches the whole board through the chip's VCC pin, so
 * unless the processor is held in reset it wakes up and drives the same bus mid-read: reads then
 * come back with corrupted patches that differ every time, as on a real back-powered board.
 */
export class SpiProgrammer {
  private readonly tool: string;
  private readonly chip: () => SpiChip | null;
  private readonly wiredOk: () => boolean;
  /** The board's processor is held in reset (the RST lead on its reset pad). */
  private readonly resetHeld: () => boolean;
  private readonly emit: (e: BenchEvent) => void;
  private readonly millis: () => number;
  private readonly file: (name: string) => Uint8Array | null;
  private reads = 0;

  constructor(opts: {
    tool: string;
    chip: () => SpiChip | null;
    wiredOk: () => boolean;
    resetHeld: () => boolean;
    emit: (e: BenchEvent) => void;
    millis: () => number;
    file: (name: string) => Uint8Array | null;
  }) {
    this.tool = opts.tool;
    this.chip = opts.chip;
    this.wiredOk = opts.wiredOk;
    this.resetHeld = opts.resetHeld;
    this.emit = opts.emit;
    this.millis = opts.millis;
    this.file = opts.file;
  }

  private say(text: string): void {
    this.emit({ type: 'serial', port: this.tool, text: text.endsWith('\n') ? text : `${text}\n`, at: this.millis() });
  }

  /** The chip's JEDEC ID, or null when nothing answers (wiring). */
  private jedec(): string | null {
    const chip = this.chip();
    if (!chip || !this.wiredOk()) return null;
    chip.select(true);
    chip.transfer(0x9f);
    const id = [chip.transfer(0), chip.transfer(0), chip.transfer(0)];
    chip.select(false);
    const hexId = id.map((b) => b.toString(16).padStart(2, '0')).join('');
    return hexId === 'ffffff' || hexId === '000000' ? null : hexId;
  }

  command(line: string): void {
    const words = line.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return;
    this.say(`$ ${line.trim()}`);
    const [cmd, ...args] = words;
    if (cmd === 'help') return this.say(HELP);
    if (cmd === 'sha256sum') return this.sha256sum(args);
    if (cmd !== 'flashrom') return this.say(`${cmd}: command not found (try help)`);

    const option = unsupported(args);
    if (option) return this.say(`Error: ${option} is not available: this Bench programmer can only detect and read chips (try help)`);
    const r = args.indexOf('-r');
    const name = r >= 0 ? args[r + 1] : undefined;
    const nameless = r >= 0 && (!name || name.startsWith('-'));
    // Without its file name, -r is the mistake to report (below), not the words after it.
    const surplus = nameless ? undefined : extra(args);
    if (surplus && OPTIONS.includes(surplus)) return this.say(`Error: ${surplus} is given twice: this Bench programmer takes each option once (try help)`);
    if (surplus) {
      const why = r < 0 ? 'on this Bench programmer, -r <file> reads the chip into a file' : 'this Bench programmer reads the chip into one file per command';
      return this.say(`Error: ${surplus} is not expected here: ${why} (try help)`);
    }
    const p = args.indexOf('-p');
    if (p < 0 || args[p + 1] !== 'ch341a_spi') return this.say('Error: no programmer given: use -p ch341a_spi');
    if (nameless) return this.say('Error: -r needs a file name');
    if (name && !/^[\w.-]{1,64}$/.test(name)) return this.say('Error: file names use letters, digits, dots, dashes and underscores');

    this.say('flashrom v1.3.0 on Linux (x86_64)\nUsing clock_gettime for delay loops (clk_id: 1, resolution: 1ns).\nFound CH341A programmer.');
    const id = this.jedec();
    const known = id ? CHIPS[id] : undefined;
    if (!id || !known) {
      return this.say('No EEPROM/flash device found.\nNote: flashrom can never write if the flash chip isn\'t found automatically.');
    }
    const chip = this.chip()!;
    this.say(`Found ${known.vendor} flash chip "${known.name}" (${chip.size / 1024} kB, SPI) on ch341a_spi.`);
    if (!name) return this.say('No operations were specified.');

    // Read Data (0x03) from address 0, clocking out the whole chip.
    chip.select(true);
    chip.transfer(0x03);
    chip.transfer(0);
    chip.transfer(0);
    chip.transfer(0);
    const data = new Uint8Array(chip.size);
    for (let i = 0; i < data.length; i++) data[i] = chip.transfer(0);
    chip.select(false);
    this.reads += 1;
    if (!this.resetHeld()) this.interfere(data);
    this.emit({ type: 'artifact', tool: 'spi-programmer', name, address: 0, data, at: this.millis() });
    this.say(`Reading flash... done.\n(${name} is in Downloads)`);
  }

  /**
   * The back-powered processor fighting the programmer: a handful of short runs of garbage, in
   * different places on every read (seeded by the read count, so it's repeatable in tests).
   */
  private interfere(data: Uint8Array): void {
    let seed = (0x9e3779b9 * this.reads) >>> 0;
    const next = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>>= 0);
    };
    const runs = 4 + (next() % 5);
    for (let r = 0; r < runs; r++) {
      const at = next() % data.length;
      const len = 16 + (next() % 48);
      for (let i = at; i < Math.min(data.length, at + len); i++) data[i] = next() & 0xff;
    }
  }

  private sha256sum(names: string[]): void {
    if (!names.length) return this.say('usage: sha256sum <file> [file …]');
    const out = names.map((n) => {
      const data = this.file(n);
      return data ? `${sha256Hex(data)}  ${n}` : `sha256sum: ${n}: No such file`;
    });
    this.say(out.join('\n'));
  }
}

/** SHA-256 (FIPS 180-4), synchronous, for the Worker (Web Crypto's digest is async). */
export function sha256Hex(data: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
    0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
    0xc67178f2,
  ]);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const bitLen = data.length * 8;
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 2 ** 32));
  view.setUint32(padded.length - 4, bitLen >>> 0);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!;
      const b = w[i - 2]!;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0;
    h[1] = (h[1]! + b) >>> 0;
    h[2] = (h[2]! + c) >>> 0;
    h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0;
    h[5] = (h[5]! + f) >>> 0;
    h[6] = (h[6]! + g) >>> 0;
    h[7] = (h[7]! + hh) >>> 0;
  }
  return [...h].map((x) => x.toString(16).padStart(8, '0')).join('');
}
