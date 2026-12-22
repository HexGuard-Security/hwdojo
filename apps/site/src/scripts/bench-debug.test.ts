import { describe, expect, it } from 'vitest';
import { benchFileName, findNext, parseHexBytes, patchedName, strings, timestamped } from './bench-debug.ts';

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

describe('Dump search', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const data = bytes('..key..BOOT..Key..boot..');

  it('starts a new term at the beginning, even when it occurs before the previous match', () => {
    const boot = findNext(data, 'boot', 0, null);
    expect(boot.at).toBe(7);
    expect(findNext(data, 'key', 0, boot).at).toBe(2);
  });

  it('goes to the next match when a term is repeated in any case, then wraps to the first', () => {
    const first = findNext(data, 'key', 0, null);
    const second = findNext(data, 'KEY', 0, first);
    const wrapped = findNext(data, 'key', 0, second);
    expect([first.at, second.at, wrapped.at]).toEqual([2, 13, 2]);
  });

  it('reports no match, however often it is repeated, and then finds the first match of another term', () => {
    const none = findNext(data, 'uart', 0, findNext(data, 'boot', 0, null));
    expect(none.at).toBe(-1);
    expect(findNext(data, 'uart', 0, none).at).toBe(-1);
    expect(findNext(data, 'key', 0, none).at).toBe(2);
  });

  it('starts again in another dump, even one with the same bytes', () => {
    const last = findNext(data, 'key', 0, null);
    expect(findNext(bytes('key..key..key'), 'key', 0, last).at).toBe(0);
    expect(findNext(data.slice(), 'key', 0, last).at).toBe(2);
  });

  it('starts again when the XOR key changes, and repeats under the same key', () => {
    // Plain "aa" at 4; under key 0x72, "aa" at 0 and 8.
    const mixed = new Uint8Array([0x13, 0x13, 0, 0, 0x61, 0x61, 0, 0, 0x13, 0x13]);
    const plain = findNext(mixed, 'aa', 0, null);
    expect(plain.at).toBe(4);
    const keyed = findNext(mixed, 'aa', 0x72, plain);
    expect(keyed.at).toBe(0);
    expect(findNext(mixed, 'aa', 0x72, keyed).at).toBe(8);
  });
});
