import { describe, expect, it } from 'vitest';
import type { BenchEvent } from '../src/protocol.ts';
import { sha256Hex, SpiProgrammer } from '../src/spi.ts';

const DETECT = 'flashrom -p ch341a_spi';
const FOUND = 'Found Winbond flash chip "W25Q16.V"';

/** A programmer clipped to a small W25Q16-style chip, with the processor held in reset. */
function programmer() {
  const contents = Uint8Array.from({ length: 1024 }, (_, i) => (i * 7) & 0xff);
  const events: BenchEvent[] = [];
  /** Everything the chip sees: each select and each byte clocked out to it. */
  const traffic: (boolean | number)[] = [];
  let reply: number[] = [];
  let command: number[] = [];
  const chip = {
    size: contents.length,
    select(on: boolean) {
      traffic.push(on);
      reply = [];
      command = [];
    },
    transfer(out: number) {
      traffic.push(out);
      if (reply.length) return reply.shift()!;
      command.push(out);
      if (command[0] === 0x9f) reply = [0xef, 0x40, 0x15];
      if (command[0] === 0x03 && command.length === 4) reply = [...contents];
      return 0xff;
    },
  };
  const files = () => events.flatMap((e) => e.type === 'artifact' ? [{ name: e.name, data: e.data }] : []);
  const tool = new SpiProgrammer({
    tool: 'spi-programmer',
    chip: () => chip,
    wiredOk: () => true,
    resetHeld: () => true,
    emit: (e) => events.push(e),
    millis: () => 0,
    file: (name) => files().find((f) => f.name === name)?.data ?? null,
  });
  /** What one command prints. */
  const run = (line: string) => {
    const from = events.length;
    tool.command(line);
    return events.slice(from).flatMap((e) => e.type === 'serial' ? [e.text] : []).join('');
  };
  return { run, files, traffic, contents };
}

describe('SPI flash programmer commands', () => {
  it.each([
    [`${DETECT} -w new.bin`, '-w'],
    [`${DETECT} -v dump.bin`, '-v'],
    [`${DETECT} --wp-status`, '--wp-status'],
    [`${DETECT} -r dump.bin -v dump.bin`, '-v'],
    [`${DETECT} -c W25Q16.V -w new.bin`, '-w'],
    [`${DETECT} old.bin -w new.bin`, '-w'],
    ['flashrom -w new.bin -p ch341a_spi', '-w'],
    ['flashrom -w new.bin', '-w'],
  ])('refuses %s without touching the chip', (line, option) => {
    const { run, files, traffic } = programmer();
    expect(run(line)).toBe(`$ ${line}\nError: ${option} is not available: this Bench programmer can only detect and read chips (try help)\n`);
    expect(files()).toEqual([]);
    expect(traffic).toEqual([]);
  });

  it.each([
    [`${DETECT} dump.bin`, 'dump.bin'],
    ['flashrom dump.bin -p ch341a_spi', 'dump.bin'],
    [`${DETECT} -c W25Q16.V dump.bin`, 'dump.bin'],
    ['flashrom dump.bin', 'dump.bin'],
  ])('refuses the stray word in %s and points to -r', (line, word) => {
    const { run, files, traffic } = programmer();
    expect(run(line)).toBe(`$ ${line}\nError: ${word} is not expected here: on this Bench programmer, -r <file> reads the chip into a file (try help)\n`);
    expect(files()).toEqual([]);
    expect(traffic).toEqual([]);
  });

  it.each([
    [`${DETECT} -r a.bin b.bin`, 'b.bin'],
    [`${DETECT} -r a.bin b.bin c.bin`, 'b.bin'],
    ['flashrom b.bin -p ch341a_spi -r a.bin', 'b.bin'],
    ['flashrom -r a.bin b.bin -p ch341a_spi', 'b.bin'],
    [`${DETECT} -c -r a.bin b.bin`, 'b.bin'],
  ])('refuses the extra word in %s', (line, word) => {
    const { run, files, traffic } = programmer();
    expect(run(line)).toBe(`$ ${line}\nError: ${word} is not expected here: this Bench programmer reads the chip into one file per command (try help)\n`);
    expect(files()).toEqual([]);
    expect(traffic).toEqual([]);
  });

  it.each([
    [`${DETECT} -r a.bin -r b.bin`, '-r'],
    [`${DETECT} -r a.bin -r`, '-r'],
    [`${DETECT} -p ch341a_spi`, '-p'],
    [`${DETECT} -r a.bin -p ch341a_spi`, '-p'],
    [`${DETECT} -c W25Q16.V -c W25Q32.V`, '-c'],
    [`${DETECT} -r a.bin -r b.bin c.bin`, '-r'],
  ])('refuses the repeated option in %s', (line, option) => {
    const { run, files, traffic } = programmer();
    expect(run(line)).toBe(`$ ${line}\nError: ${option} is given twice: this Bench programmer takes each option once (try help)\n`);
    expect(files()).toEqual([]);
    expect(traffic).toEqual([]);
  });

  it.each([
    'flashrom -r -p ch341a_spi',
    `${DETECT} -r`,
    `${DETECT} -r -c W25Q16.V`,
    `${DETECT} -r -w new.bin`,
  ])('asks for the missing file name in %s', (line) => {
    const { run, files, traffic } = programmer();
    const out = run(line);
    expect(out).toContain('Error: -r needs a file name');
    expect(files()).toEqual([]);
    expect(traffic).toEqual([]);
  });

  it.each([DETECT, `${DETECT} -c W25Q16.V`])('detects the chip with %s', (line) => {
    const { run, files, traffic } = programmer();
    const out = run(line);
    expect(out).toContain(FOUND);
    expect(out).toContain('No operations were specified.');
    expect(files()).toEqual([]);
    expect(traffic).toEqual([true, 0x9f, 0, 0, 0, false]);
  });

  it.each([
    `${DETECT} -r dump.bin`,
    'flashrom -r dump.bin -p ch341a_spi',
    `${DETECT} -c W25Q16.V -r dump.bin`,
    'flashrom -c W25Q16.V -r dump.bin -p ch341a_spi',
  ])('reads the whole chip with %s', (line) => {
    const { run, files, contents } = programmer();
    const out = run(line);
    expect(out).toContain(FOUND);
    expect(out).toContain('Reading flash... done.');
    expect(files()).toEqual([{ name: 'dump.bin', data: contents }]);
    expect(run('sha256sum dump.bin')).toContain(`${sha256Hex(contents)}  dump.bin`);
  });

  it('still lists its commands and asks for a programmer', () => {
    const { run, traffic } = programmer();
    expect(run('help')).toContain('flashrom -p ch341a_spi -r <file>');
    expect(run('flashrom')).toContain('Error: no programmer given: use -p ch341a_spi');
    expect(traffic).toEqual([]);
  });
});
