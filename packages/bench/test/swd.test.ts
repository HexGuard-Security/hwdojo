import { describe, expect, it } from 'vitest';
import { type DebugPort, REGIONS } from '../src/engines/rp2040.ts';
import type { BenchEvent } from '../src/protocol.ts';
import { MAX_DUMP, SwdProbe } from '../src/swd.ts';

const KB = 1024;
const FLASH = REGIONS.flash.start;

/** A connected SWD probe on a halted target, with one Bench file of `fileSize` bytes. */
function probe(fileSize = 0) {
  const events: BenchEvent[] = [];
  const target: DebugPort = {
    idcode: 0x0bc12477,
    halted: true,
    halt() {},
    resume() {},
    registers: () => [],
    read: (_address, length) => new Uint8Array(length),
    readWord: () => 0,
    writeWord: () => 'ok',
    programFlash: (offset, data) => ({ verified: true, sectors: [Math.floor(offset / 4096), Math.floor((offset + data.length - 1) / 4096)] }),
  };
  const swd = new SwdProbe({
    tool: 'swd-probe',
    target: () => target,
    wiredOk: () => true,
    emit: (e) => events.push(e),
    millis: () => 0,
    resetTarget() {},
    file: (name) => (name === 'fw.bin' ? new Uint8Array(fileSize) : null),
  });
  swd.command('init');
  /** The probe's last message after a command. */
  return (line: string) => {
    swd.command(line);
    return events.flatMap((e) => (e.type === 'serial' ? [e.text] : [])).at(-1);
  };
}

const dump = (size: number) => probe()(`dump_image fw.bin ${FLASH} ${size}`);
const write = (size: number) => probe(size)(`flash write_image fw.bin ${FLASH}`);

/** The seconds a message reports. */
const seconds = (text: string | undefined) => Number(/ in (\d+\.\d{2})s/.exec(text ?? '')?.[1]);

describe('SWD probe transfer times', () => {
  // 622592 bytes is 9.5 steps of 64 KB, where the rounded hundredths reach 10.
  it.each([
    [1, '0.01s'],
    [256 * KB, '0.04s'],
    [622_591, '0.09s'],
    [622_592, '0.10s'],
    [2048 * KB, '0.32s'],
  ])('dump_image of %i bytes reports %s', (size, time) => {
    expect(dump(size)).toBe(`dumped ${size} bytes in ${time} (fw.bin is in Downloads)\n`);
  });

  // 155648 bytes is 9.5 steps of 16 KB.
  it.each([
    [1, '0.01s'],
    [64 * KB, '0.04s'],
    [155_647, '0.09s'],
    [155_648, '0.10s'],
    [2048 * KB, '1.28s'],
  ])('flash write_image of %i bytes reports %s', (size, time) => {
    expect(write(size)).toBe(`wrote ${size} bytes from file fw.bin in ${time}\n`);
  });

  it.each([
    ['dump_image', dump],
    ['flash write_image', write],
  ])('%s never reports a shorter time for a larger transfer', (_name, transfer) => {
    let last = 0;
    for (let size = 8 * KB; size <= MAX_DUMP; size += 8 * KB) {
      const time = seconds(transfer(size));
      expect(time).toBeGreaterThanOrEqual(last);
      last = time;
    }
  });
});

/** A connected SWD probe on a small target that records everything done to it. */
function recorded({ halted = true } = {}) {
  const events: BenchEvent[] = [];
  const calls: unknown[][] = [];
  const target: DebugPort = {
    idcode: 0x0bc12477,
    halted,
    halt: () => void calls.push(['halt']),
    resume: () => void calls.push(['resume']),
    registers: () => [
      { name: 'pc', value: 0x10000100 },
      { name: 'sp', value: 0x20042000 },
    ],
    read: (address, length) => {
      calls.push(['read', address, length]);
      return new Uint8Array(length);
    },
    readWord: (address) => {
      calls.push(['readWord', address]);
      return 0x1234;
    },
    writeWord: (address, value) => {
      calls.push(['writeWord', address, value]);
      return 'ok';
    },
    programFlash: (offset, data, erase) => {
      calls.push(['programFlash', offset, data.length, erase]);
      return { verified: true, sectors: [0, 0] };
    },
  };
  const swd = new SwdProbe({
    tool: 'swd-probe',
    target: () => target,
    wiredOk: () => true,
    emit: (e) => events.push(e),
    millis: () => 0,
    resetTarget: (halt) => void calls.push(['reset', halt]),
    file: (name) => (name === 'fw.bin' ? new Uint8Array(4096) : null),
  });
  swd.command('init');
  /** What one command said (without its echo), did to the target, and emitted besides text. */
  return (line: string) => {
    events.length = 0;
    calls.length = 0;
    swd.command(line);
    return {
      text: events.flatMap((e) => (e.type === 'serial' ? [e.text] : [])).slice(1).join(''),
      calls: [...calls],
      events: events.flatMap((e) => (e.type === 'serial' ? [] : [e.type])),
    };
  };
}

describe('SWD probe arguments', () => {
  const flashUsage = 'flash write_image [erase] <file> <address> [bin]';

  it.each([
    ['init halt', 'halt', 'init'],
    ['connect now', 'now', 'connect'],
    ['halt 100', '100', 'halt'],
    ['resume 0x20000000', '0x20000000', 'resume'],
    ['reg pc 0x0', '0x0', 'reg [name]'],
    ['mdw 0x20000000 4 5', '5', 'mdw <address> [count]'],
    ['mww 0x20000000 1 2 3', '3', 'mww <address> <value> [count]'],
    ['dump_image ram.bin 0x20000000 16 bin', 'bin', 'dump_image <file> <address> <size>'],
    ['reset hlat', 'hlat', 'reset [run|halt|init]'],
    ['reset HALT', 'HALT', 'reset [run|halt|init]'],
    ['reset halt now', 'now', 'reset [run|halt|init]'],
    ['reset run halt', 'halt', 'reset [run|halt|init]'],
    ['flash write_image fw.bin 0x10000000 elf', 'elf', flashUsage],
    ['flash write_image erase fw.bin 0x10000000 0x100', '0x100', flashUsage],
    ['flash write_image fw.bin 0x10000000 bin 0', '0', flashUsage],
  ])('refuses %s without side effects', (line, argument, usage) => {
    // Both states, so a refusal can't be mistaken for "target not halted".
    for (const halted of [true, false]) {
      expect(recorded({ halted })(line)).toEqual({ text: `Error: ${argument} is not supported here\nusage: ${usage}\n`, calls: [], events: [] });
    }
  });

  it.each([
    ['reset', false],
    ['reset run', false],
    ['reset halt', true],
    ['reset init', true],
  ])('%s resets the target with halt %s', (line, halt) => {
    expect(recorded()(line)).toEqual({
      text: halt ? 'target halted due to debug-request, current mode: Thread\n' : 'Info : rp2040.core0: target state: running\n',
      calls: [['reset', halt]],
      events: ['debug'],
    });
  });

  it.each<[string, string, unknown[][], string[]]>([
    ['help', 'reset [run|halt|init]', [], []],
    ['init', 'SWD DPIDR 0x0bc12477', [], ['debug']],
    ['connect', 'SWD DPIDR 0x0bc12477', [], ['debug']],
    ['halt', 'pc: 0x10000100 msp: 0x20042000', [['halt']], ['debug']],
    ['resume', 'target state: running', [['resume']], ['debug']],
    ['reg', 'pc (/32): 0x10000100\nsp (/32): 0x20042000\n', [], []],
    ['reg sp', 'sp (/32): 0x20042000\n', [], []],
    ['mdw 0x20000000', '0x20000000: 00001234\n', [['readWord', 0x20000000]], []],
    ['mdw 0x20000000 2', '0x20000000: 00001234 00001234\n', [['readWord', 0x20000000], ['readWord', 0x20000004]], []],
    ['mww 0x20000000 7', '', [['writeWord', 0x20000000, 7]], ['write']],
    ['mww 0x20000000 7 2', '', [['writeWord', 0x20000000, 7], ['writeWord', 0x20000004, 7]], ['write']],
    ['dump_image ram.bin 0x20000000 16', 'dumped 16 bytes', [['read', 0x20000000, 16]], ['artifact']],
    ['flash write_image fw.bin 0x10000000', 'wrote 4096 bytes', [['programFlash', 0, 4096, false]], ['write']],
    ['flash write_image fw.bin 0x10000000 bin', 'wrote 4096 bytes', [['programFlash', 0, 4096, false]], ['write']],
    ['flash write_image erase fw.bin 0x10000000', 'auto erase enabled', [['programFlash', 0, 4096, true]], ['write']],
    ['flash write_image erase fw.bin 0x10000000 bin', 'auto erase enabled', [['programFlash', 0, 4096, true]], ['write']],
  ])('still accepts %s', (line, text, calls, events) => {
    const result = recorded()(line);
    expect(result.text).toContain(text);
    expect(result.text).not.toContain('Error');
    expect(result.calls).toEqual(calls);
    expect(result.events).toEqual(events);
  });
});
