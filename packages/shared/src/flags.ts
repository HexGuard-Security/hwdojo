/**
 * Flags (ADR 0003): format, placeholder and the encoding registry. Shared by the
 * content build (which checks each Lab's firmware) and the server (which patches
 * each Learner's Flag into it), so the two can never disagree.
 * Pure: no secrets here. Deriving a Learner's Flag needs the server's key.
 */

export const FLAG_PREFIX = 'hwdojo{';
export const FLAG_HEX = 16;

/** Length of a Flag for a word: hwdojo{ + word + _ + 16 hex + }. */
export const flagLength = (word: string) => FLAG_PREFIX.length + word.length + 1 + FLAG_HEX + 1;

/** The fixed-length text every Lab's firmware carries (encoded) where the Flag goes. */
export function placeholderText(length: number): string {
  const base = '@@HWDOJO_FLAG_PLACEHOLDER_';
  if (length < base.length + 1) throw new Error(`Flag length ${length} is too short for the placeholder`);
  return base + '@'.repeat(length - base.length);
}

export interface Encoding {
  name: string;
  encode(bytes: Uint8Array): Uint8Array;
}

/** The registry: named encodings a Lab may declare. `plain` never exists. */
export function encodingFor(name: string): Encoding | null {
  const xor = /^xor8:0x([0-9a-fA-F]{2})$/.exec(name);
  if (xor) {
    const key = Number.parseInt(xor[1] ?? '0', 16);
    if (key === 0) return null; // xor with 0 is plain text
    return { name, encode: (bytes) => bytes.map((b) => b ^ key) };
  }
  return null;
}

const ascii = (text: string) => new TextEncoder().encode(text);

/** The encoded placeholder bytes, as they appear in a Lab's firmware image. */
export function encodedPlaceholder(length: number, encoding: Encoding): Uint8Array {
  return encoding.encode(ascii(placeholderText(length)));
}

/** Every offset where `needle` occurs in `haystack`. */
export function findAll(haystack: Uint8Array, needle: Uint8Array): number[] {
  const out: number[] = [];
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    out.push(i);
  }
  return out;
}

/** A copy of `image` with the encoded Flag written over the placeholder at `offset`. */
export function patchFlag(image: Uint8Array, offset: number, flag: string, encoding: Encoding): Uint8Array {
  const copy = image.slice();
  copy.set(encoding.encode(ascii(flag)), offset);
  return copy;
}

/** Matching rules for a submission: surrounding whitespace and case are ignored, the wrapper is optional. */
export function normaliseSubmission(input: string): string {
  const s = input.trim().toLowerCase();
  const wrapped = /^hwdojo\{(.*)\}$/.exec(s);
  return wrapped ? (wrapped[1] ?? '') : s;
}

/** Anything that looks like a real Flag. Content must never contain one in plain text. */
export const REAL_LOOKING_FLAG = /hwdojo\{[a-z0-9]+_[0-9a-f]{16}\}/i;
