/**
 * Serial framing for the landing page's scope capture (spec #95): the real UART bit sequence
 * a device would send, so the drawing is a true capture, not decoration.
 */

/** One byte as a UART 8N1 frame: start bit (0), eight data bits least significant first, stop bit (1). */
export function frame8N1(byte: number): number[] {
  if (!Number.isInteger(byte) || byte < 0 || byte > 255) throw new RangeError(`not a byte: ${byte}`);
  const data = Array.from({ length: 8 }, (_, i) => (byte >> i) & 1);
  return [0, ...data, 1];
}

export interface Capture {
  /** The line level at each bit time, idle (1) before, between and after frames. */
  bits: number[];
  /** Where each byte's frame sits in `bits` (start bit to stop bit) and its decode. */
  frames: { start: number; length: number; byte: number; char: string }[];
}

/** A capture of `text` sent as 8N1 frames, with `idle` bit times of idle line around and between them. */
export function capture(text: string, idle = 2): Capture {
  const bits: number[] = Array(idle).fill(1);
  const frames: Capture['frames'] = [];
  for (const char of text) {
    const byte = char.charCodeAt(0);
    frames.push({ start: bits.length, length: 10, byte, char });
    bits.push(...frame8N1(byte), ...Array<number>(idle - 1).fill(1));
  }
  return { bits, frames };
}
