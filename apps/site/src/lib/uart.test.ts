import { describe, expect, it } from 'vitest';
import { capture, frame8N1 } from './uart.ts';

describe('frame8N1', () => {
  it('frames a byte as start, eight data bits LSB first, stop', () => {
    // 'h' = 0x68 = 0b0110_1000 → LSB first 0,0,0,1,0,1,1,0
    expect(frame8N1(0x68)).toEqual([0, 0, 0, 0, 1, 0, 1, 1, 0, 1]);
    // 'w' = 0x77 = 0b0111_0111 → LSB first 1,1,1,0,1,1,1,0
    expect(frame8N1(0x77)).toEqual([0, 1, 1, 1, 0, 1, 1, 1, 0, 1]);
  });

  it('refuses anything that is not a byte', () => {
    expect(() => frame8N1(256)).toThrow(RangeError);
  });
});

describe('capture', () => {
  it('lays out "hw" as two frames on an idle-high line', () => {
    const { bits, frames } = capture('hw');
    expect(frames.map((f) => [f.start, f.byte.toString(16), f.char])).toEqual([
      [2, '68', 'h'],
      [13, '77', 'w'],
    ]);
    expect(bits.slice(0, 2)).toEqual([1, 1]);
    expect(bits.slice(2, 12)).toEqual(frame8N1(0x68));
    expect(bits.slice(13, 23)).toEqual(frame8N1(0x77));
    expect(bits.at(-1)).toBe(1);
  });
});
