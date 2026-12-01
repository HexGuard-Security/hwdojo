/** Parses an Intel HEX image into AVR program memory (16-bit words). */
export function loadHex(hex: string, flashBytes = 0x8000): Uint16Array {
  const bytes = new Uint8Array(flashBytes);
  let base = 0;
  for (const raw of hex.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line[0] !== ':') throw new Error(`Bad HEX line: ${line}`);
    const count = Number.parseInt(line.slice(1, 3), 16);
    const address = Number.parseInt(line.slice(3, 7), 16);
    const type = Number.parseInt(line.slice(7, 9), 16);
    if (type === 0x00) {
      for (let i = 0; i < count; i++) bytes[base + address + i] = Number.parseInt(line.slice(9 + i * 2, 11 + i * 2), 16);
    } else if (type === 0x02) {
      base = Number.parseInt(line.slice(9, 13), 16) << 4;
    } else if (type === 0x04) {
      base = Number.parseInt(line.slice(9, 13), 16) << 16;
    } else if (type === 0x01) {
      break;
    }
  }
  return new Uint16Array(bytes.buffer);
}

/** Raw flash bytes (base64) as AVR program memory. */
export function loadBin(base64: string, flashBytes = 0x8000): Uint16Array {
  const raw = atob(base64);
  const bytes = new Uint8Array(flashBytes);
  for (let i = 0; i < Math.min(raw.length, flashBytes); i++) bytes[i] = raw.charCodeAt(i);
  return new Uint16Array(bytes.buffer);
}
