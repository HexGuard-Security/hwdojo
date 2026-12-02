import { describe, expect, it } from 'vitest';
import { encodedPlaceholder, encodingFor, findAll, flagLength, normaliseSubmission, patchFlag, placeholderText } from './flags.ts';

describe('flags', () => {
  it('computes the Flag length for a word', () => {
    expect(flagLength('blink')).toBe(30);
    expect('hwdojo{blink_0123456789abcdef}'.length).toBe(30);
  });

  it('builds a fixed-length placeholder', () => {
    expect(placeholderText(30)).toBe('@@HWDOJO_FLAG_PLACEHOLDER_@@@@');
    expect(() => placeholderText(20)).toThrow();
  });

  it('knows xor8 encodings and refuses plain', () => {
    expect(encodingFor('xor8:0x5A')?.encode(new Uint8Array([0x41]))).toEqual(new Uint8Array([0x41 ^ 0x5a]));
    expect(encodingFor('plain')).toBeNull();
    expect(encodingFor('xor8:0x00')).toBeNull();
  });

  it('knows xorseq encodings: the key moves on 0x1F per byte, so no single XOR byte decodes them', () => {
    const enc = encodingFor('xorseq:0xA7')!;
    expect(enc.encode(new Uint8Array([0x41, 0x41, 0x41]))).toEqual(new Uint8Array([0x41 ^ 0xa7, 0x41 ^ 0xc6, 0x41 ^ 0xe5]));
    const placeholder = encodedPlaceholder(30, enc);
    for (let k = 1; k < 256; k++) {
      expect(new TextDecoder('latin1').decode(placeholder.map((b) => b ^ k))).not.toContain('PLACEHOLDER');
    }
    expect(encodingFor('xorseq:0xZZ')).toBeNull();
  });

  it('finds the encoded placeholder and patches an encoded Flag over it', () => {
    const enc = encodingFor('xor8:0x5A')!;
    const ph = encodedPlaceholder(30, enc);
    const image = new Uint8Array([1, 2, ...ph, 3]);
    expect(findAll(image, ph)).toEqual([2]);
    const patched = patchFlag(image, 2, 'hwdojo{blink_0123456789abcdef}', enc);
    expect(findAll(patched, ph)).toEqual([]);
    const decoded = new TextDecoder().decode(enc.encode(patched.slice(2, 32)));
    expect(decoded).toBe('hwdojo{blink_0123456789abcdef}');
    expect(image[2]).toBe(ph[0]); // the original image is untouched
  });

  it('normalises submissions: whitespace, case and the optional wrapper', () => {
    expect(normaliseSubmission('  HWDOJO{Blink_0123456789ABCDEF} ')).toBe('blink_0123456789abcdef');
    expect(normaliseSubmission('blink_0123456789abcdef')).toBe('blink_0123456789abcdef');
  });
});
