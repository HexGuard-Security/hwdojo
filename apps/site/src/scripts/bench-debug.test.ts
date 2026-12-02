import { describe, expect, it } from 'vitest';
import { benchFileName, parseHexBytes, patchedName, strings, timestamped } from './bench-debug.ts';

describe('Dump viewer helpers', () => {
  it('reads new bytes as hex pairs, with or without spaces, commas or 0x', () => {
    expect(parseHexBytes('02 00 00 00')).toEqual(new Uint8Array([2, 0, 0, 0]));
    expect(parseHexBytes('0x02,0xff')).toEqual(new Uint8Array([2, 0xff]));
    expect(parseHexBytes('DEADbeef')).toEqual(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    for (const bad of ['', '2', '0g', '02 0', 'hello']) expect(parseHexBytes(bad)).toBeNull();
    expect(parseHexBytes('00'.repeat(4097))).toBeNull();
  });

  it('names patched copies once, and keeps opened names to what the Bench accepts', () => {
    expect(patchedName('config.bin')).toBe('config-patched.bin');
    expect(patchedName('config-patched.bin')).toBe('config-patched.bin');
    expect(patchedName('dump')).toBe('dump-patched');
    expect(benchFileName('my dump (1).bin')).toBe('my_dump_1_.bin');
    expect(benchFileName('../../etc/passwd')).toBe('_.._etc_passwd');
    expect(benchFileName('')).toBe('file.bin');
    expect(benchFileName(`${'a'.repeat(80)}.bin`)).toHaveLength(64);
  });

  it('timestamps download names and finds strings', () => {
    expect(timestamped('ram.bin', new Date(2026, 11, 2, 14, 5, 9))).toBe('ram-20261202-140509.bin');
    expect(strings(new TextEncoder().encode('\0\0DLCONFIG\0ab\0'), 0x1000_1000)).toEqual([{ address: 0x1000_1002, text: 'DLCONFIG' }]);
  });
});
