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
