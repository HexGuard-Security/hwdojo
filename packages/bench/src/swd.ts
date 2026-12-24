import { type DebugPort, REGIONS } from './engines/rp2040.ts';
import type { BenchEvent } from './protocol.ts';

/** The largest dump_image the probe takes in one go (all of a 2 MB flash). */
export const MAX_DUMP = 2 * 1024 * 1024;
const MAX_MDW = 256;
const MAX_MWW = 256;

const hex = (n: number, width = 8) => `0x${(n >>> 0).toString(16).padStart(width, '0')}`;
const parseNumber = (s: string | undefined): number | null => {
  if (!s) return null;
  const n = /^0x[0-9a-f]+$/i.test(s) ? Number.parseInt(s, 16) : /^\d+$/.test(s) ? Number.parseInt(s, 10) : Number.NaN;
  return Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff ? n : null;
};
/** The simulated time a transfer takes, one hundredth of a second per `step` bytes (never under 0.01s). */
const duration = (bytes: number, step: number) => `${(Math.max(1, Math.round(bytes / step)) / 100).toFixed(2)}s`;

const HELP = [
  'Commands (OpenOCD style):',
  '  init                              connect to the target over SWD',
  '  halt | resume                     stop or restart the CPU',
  '  reg [name]                        show core registers (halted only)',
  '  mdw <address> [count]             read 32-bit words',
  '  mww <address> <value> [count]     write a 32-bit word (count times)',
  '  dump_image <file> <address> <size> save memory to a file (see Downloads)',
  '  flash write_image [erase] <file> <address> [bin]',
  '                                    program a file into flash (halted only)',
  '  reset [run|halt|init]             reset the target (halt and init stop it)',
].join('\n');

/** How each command is typed, and the most arguments it takes. `flash` checks its own. */
const SYNTAX: Record<string, { usage: string; max: number }> = {
  init: { usage: 'usage: init', max: 0 },
  connect: { usage: 'usage: connect', max: 0 },
  halt: { usage: 'usage: halt', max: 0 },
  resume: { usage: 'usage: resume', max: 0 },
  reg: { usage: 'usage: reg [name]', max: 1 },
  mdw: { usage: 'usage: mdw <address> [count]', max: 2 },
  mww: { usage: 'usage: mww <address> <value> [count]', max: 3 },
  dump_image: { usage: 'usage: dump_image <file> <address> <size>', max: 3 },
  reset: { usage: 'usage: reset [run|halt|init]', max: 1 },
};
/** What `reset` accepts. This target has no init script, so init only stops it, like halt. */
const RESET_MODES = ['run', 'halt', 'init'];

/** The first argument the probe doesn't support: one too many, or an unknown way to reset. */
function unsupported(cmd: string, args: string[]): string | undefined {
  const { max } = SYNTAX[cmd]!;
  return args.find((a, i) => i >= max || (cmd === 'reset' && !RESET_MODES.includes(a)));
}

/**
 * The SWD probe, modelled at the transaction level (no bit-banged wire protocol):
 * it answers only with GND, SWDIO and SWCLK on the right pads, then reads the
 * target through its debug port. Its terminal speaks a small OpenOCD subset.
 */
export class SwdProbe {
  private connected = false;
  private readonly tool: string;
  private readonly target: () => DebugPort | null;
  private readonly wiredOk: () => boolean;
  private readonly emit: (e: BenchEvent) => void;
  private readonly millis: () => number;
  private readonly resetTarget: (halt: boolean) => void;
  private readonly file: (name: string) => Uint8Array | null;

  constructor(opts: {
    tool: string;
    target: () => DebugPort | null;
    wiredOk: () => boolean;
    emit: (e: BenchEvent) => void;
    millis: () => number;
    resetTarget: (halt: boolean) => void;
    /** A Bench file by name (a dump, an opened file or a patched copy), for flash write_image. */
    file?: (name: string) => Uint8Array | null;
  }) {
    this.tool = opts.tool;
    this.target = opts.target;
    this.wiredOk = opts.wiredOk;
    this.emit = opts.emit;
    this.millis = opts.millis;
    this.resetTarget = opts.resetTarget;
    this.file = opts.file ?? (() => null);
  }

  private say(text: string): void {
    this.emit({ type: 'serial', port: this.tool, text: text.endsWith('\n') ? text : `${text}\n`, at: this.millis() });
  }

  private state(): void {
    const t = this.target();
    this.emit({ type: 'debug', tool: this.tool, connected: this.connected, halted: this.connected && !!t?.halted, idcode: this.connected && t ? t.idcode : null, at: this.millis() });
  }

  /** A lead moved: losing the wiring drops the connection. */
  wiringChanged(): void {
    if (this.connected && !this.wiredOk()) {
      this.connected = false;
      this.say('Error: lost connection to the target (check the probe leads)');
      this.state();
    }
  }

  /** After the target was rebuilt by a reset, report its state again. */
  targetReset(): void {
    if (this.connected) this.state();
  }

  command(line: string): void {
    const [cmd = '', ...args] = line.trim().split(/\s+/);
    if (!cmd) return;
    this.say(`> ${line.trim()}`);
    const t = this.target();
    if (cmd === 'help') return this.say(HELP);
    const usage = Object.hasOwn(SYNTAX, cmd) ? SYNTAX[cmd]!.usage : '';
    const extra = usage && unsupported(cmd, args);
    if (extra) return this.say(`Error: ${extra} is not supported here\n${usage}`);
    switch (cmd) {
      case 'init':
      case 'connect':
        if (!t || !this.wiredOk()) {
          this.connected = false;
          this.say('Error: Error connecting DP: cannot read IDR\n(no answer on SWDIO/SWCLK: check the probe leads, including GND)');
        } else {
          this.connected = true;
          this.say(`Info : SWD DPIDR ${hex(t.idcode)}\nInfo : rp2040.core0: hardware has 4 breakpoints, 2 watchpoints\nInfo : rp2040.core0: target state: ${t.halted ? 'halted' : 'running'}`);
        }
        return this.state();
    }
    if (!this.connected || !t) return this.say('Error: not connected to a target: run init first');
    switch (cmd) {
      case 'halt': {
        t.halt();
        const reg = (n: string) => t.registers().find((r) => r.name === n)?.value ?? 0;
        this.say(`target halted due to debug-request, current mode: Thread\nxPSR: ${hex(reg('xPSR'))} pc: ${hex(reg('pc'))} msp: ${hex(reg('sp'))}`);
        return this.state();
      }
      case 'resume':
        t.resume();
        this.say('Info : rp2040.core0: target state: running');
        return this.state();
      case 'reg': {
        if (!t.halted) return this.say('Error: target not halted');
        const regs = t.registers().filter((r) => !args[0] || r.name === args[0]);
        if (!regs.length) return this.say(`Error: no register named ${args[0]}`);
        return this.say(regs.map((r) => `${r.name} (/32): ${hex(r.value)}`).join('\n'));
      }
      case 'mdw': {
        const address = parseNumber(args[0]);
        const count = args[1] === undefined ? 1 : parseNumber(args[1]);
        if (address === null || count === null || count < 1) return this.say(usage);
        if (count > MAX_MDW) return this.say(`Error: at most ${MAX_MDW} words at a time (use dump_image for more)`);
        if (address % 4) return this.say('Error: address must be 4-byte aligned');
        const rows: string[] = [];
        for (let i = 0; i < count; i += 4) {
          const words: string[] = [];
          for (let j = i; j < Math.min(count, i + 4); j++) {
            const w = t.readWord(address + j * 4);
            if (w === null) {
              rows.push(`Error: Failed to read memory at ${hex(address + j * 4)}`);
              return this.say(rows.join('\n'));
            }
            words.push((w >>> 0).toString(16).padStart(8, '0'));
          }
          rows.push(`${hex(address + i * 4)}: ${words.join(' ')}`);
        }
        return this.say(rows.join('\n'));
      }
      case 'dump_image': {
        const [file, a, s] = args;
        const address = parseNumber(a);
        const size = parseNumber(s);
        if (!file || address === null || size === null || size < 1) return this.say(usage);
        if (!/^[\w.-]{1,64}$/.test(file)) return this.say('Error: file names use letters, digits, dots, dashes and underscores');
        if (size > MAX_DUMP) return this.say(`Error: at most ${MAX_DUMP} bytes per dump`);
        const data = t.read(address, size);
        if (!data) return this.say(`Error: Failed to read memory at ${hex(address)} (+${size} bytes): dump from ROM, flash or SRAM`);
        this.emit({ type: 'artifact', tool: 'swd-probe', name: file, address, data, at: this.millis() });
        return this.say(`dumped ${size} bytes in ${duration(size, 65536)} (${file} is in Downloads)`);
      }
      case 'mww': {
        const address = parseNumber(args[0]);
        const value = parseNumber(args[1]);
        const count = args[2] === undefined ? 1 : parseNumber(args[2]);
        if (address === null || value === null || count === null || count < 1) return this.say(usage);
        if (count > MAX_MWW) return this.say(`Error: at most ${MAX_MWW} words at a time`);
        if (address % 4) return this.say('Error: address must be 4-byte aligned');
        for (let i = 0; i < count; i++) {
          const at = address + i * 4;
          const result = t.writeWord(at, value);
          if (result === 'read-only') {
            return this.say(
              at >= REGIONS.flash.start && at < REGIONS.flash.start + REGIONS.flash.size
                ? `Error: Failed to write memory at ${hex(at)}: flash is read-only on the bus (program it with flash write_image)`
                : `Error: Failed to write memory at ${hex(at)}: ROM is read-only`,
            );
          }
          if (result === 'fault') return this.say(`Error: Failed to write memory at ${hex(at)}`);
        }
        this.emit({ type: 'write', tool: this.tool, kind: 'memory', address, size: count * 4, file: null, verified: true, at: this.millis() });
        return;
      }
      case 'flash':
        return this.flash(t, args);
      case 'reset': {
        const halt = args[0] === 'halt' || args[0] === 'init';
        this.resetTarget(halt);
        this.say(halt ? 'target halted due to debug-request, current mode: Thread' : 'Info : rp2040.core0: target state: running');
        return this.state();
      }
      default:
        return this.say(`invalid command name "${cmd}" (try help)`);
    }
  }

  /** `flash write_image [erase] <file> <address> [bin]`: OpenOCD's flash programming, for the one flash bank. Every file is binary, so the type changes nothing. */
  private flash(t: DebugPort, args: string[]): void {
    const usage = 'usage: flash write_image [erase] <file> <address> [bin]';
    if (args[0] !== 'write_image') return this.say(`Error: only flash write_image is supported here\n${usage}`);
    const rest = args.slice(1);
    const erase = rest[0] === 'erase';
    if (erase) rest.shift();
    const extra = rest.find((arg, i) => i > 2 || (i === 2 && arg !== 'bin'));
    if (extra) return this.say(`Error: ${extra} is not supported here\n${usage}`);
    const [name, a] = rest;
    if (!name) return this.say(usage);
    const data = this.file(name);
    if (!data) return this.say(`Error: no file named ${name} (dump one, open one or save a patched copy first)`);
    if (!data.length) return this.say(`Error: ${name} is empty`);
    const address = a === undefined ? 0 : parseNumber(a);
    if (address === null) return this.say(usage);
    const { start, size } = REGIONS.flash;
    if (address < start || address >= start + size) {
      return this.say(`Error: no flash bank found for address ${hex(address)} (the flash starts at ${hex(start)}: give the address to write to)`);
    }
    if (address + data.length > start + size) return this.say(`Error: ${name} (${data.length} bytes) doesn't fit in flash from ${hex(address)}`);
    if (!t.halted) return this.say('Error: target not halted (halt the target before programming flash)');
    const { verified, sectors } = t.programFlash(address - start, data, erase);
    const lines: string[] = [];
    if (erase) {
      lines.push('auto erase enabled');
      const covered = (sectors[1] - sectors[0] + 1) * 4096;
      if (covered !== data.length) {
        lines.push(`Warn : erased sectors ${sectors[0]} through ${sectors[1]}: ${covered - data.length} bytes of them outside ${name} now read 0xff`);
      }
    }
    lines.push(`wrote ${data.length} bytes from file ${name} in ${duration(data.length, 16384)}`);
    if (!verified) {
      lines.push(`Warn : flash at ${hex(address)} doesn't read back as ${name}: flash bits only clear when programmed, so erase first (flash write_image erase ...)`);
    }
    this.emit({ type: 'write', tool: this.tool, kind: 'flash', address, size: data.length, file: name, verified, at: this.millis() });
    this.say(lines.join('\n'));
  }
}
