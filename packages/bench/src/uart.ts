/**
 * The UART as a physical line (ported from v1). avr8js exposes the USART only at
 * byte level, so frames are rebuilt as cycle-timed edges and decoded by a
 * software receiver at whatever baud the Learner chose: a wrong baud really
 * gives garbage, because the samples land in the wrong places.
 */
export interface Edge {
  cycle: number;
  level: 0 | 1;
}

/** One 8N1 frame (start, 8 data bits LSB first, stop) starting at `cycle`, as level changes. */
export function frameEdges(byte: number, cycle: number, baud: number, cpuHz: number, idle: 0 | 1 = 1): Edge[] {
  const cpb = cpuHz / baud;
  const cells: (0 | 1)[] = [0];
  for (let k = 0; k < 8; k++) cells.push(((byte >> k) & 1) as 0 | 1);
  cells.push(1);
  const edges: Edge[] = [];
  let level = idle;
  cells.forEach((cell, i) => {
    if (cell !== level) {
      level = cell;
      edges.push({ cycle: cycle + Math.round(i * cpb), level });
    }
  });
  return edges;
}

function levelAt(edges: Edge[], cycle: number): 0 | 1 {
  // A live capture can span thousands of transitions. Locate the last edge at or
  // before the sample without scanning the whole trace again for every bit.
  let lo = 0;
  let hi = edges.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (edges[mid]!.cycle <= cycle) lo = mid + 1;
    else hi = mid;
  }
  return edges[lo - 1]?.level ?? 1;
}

/** Samples one frame that starts at `start` at the receiver's baud. */
export function sampleFrame(edges: Edge[], start: number, baud: number, cpuHz: number): { byte: number; framingError: boolean } {
  const cpb = cpuHz / baud;
  let byte = 0;
  for (let k = 0; k < 8; k++) byte |= levelAt(edges, start + Math.round((k + 1.5) * cpb)) << k;
  return { byte, framingError: levelAt(edges, start + Math.round(9.5 * cpb)) !== 1 };
}

/** What a receiver at `rxBaud` makes of a byte sent at `txBaud`; null when the frame is broken. */
export function receive(byte: number, txBaud: number, rxBaud: number, cpuHz: number): number | null {
  const edges = frameEdges(byte, 0, txBaud, cpuHz);
  const frame = sampleFrame(edges, 0, rxBaud, cpuHz);
  return frame.framingError ? null : frame.byte;
}

export interface Measurements {
  edges: number;
  /** Shortest high or low period, in microseconds. */
  minPulseUs: number | null;
  /** The standard baud rate closest to 1 / shortest pulse. */
  inferredBaud: number | null;
  /** Fraction of the capture the line was high, 0..1. */
  dutyCycle: number | null;
  /** The capture decoded as 8N1 at the inferred baud (printable characters, others as ·). */
  decoded: string;
}

const STANDARD_BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800];

/** Measures a captured window of edges (as a logic analyzer would show them). Decoding starts at
 * `decodeFrom`: a window can open mid-character, where a falling edge may be a data bit. */
export function measure(edges: Edge[], cpuHz: number, windowStart: number, windowEnd: number, initial: 0 | 1 = 1, uart = true, decodeFrom = windowStart): Measurements {
  if (edges.length < 2) return { edges: edges.length, minPulseUs: null, inferredBaud: null, dutyCycle: null, decoded: '' };
  let min = Infinity;
  for (let i = 1; i < edges.length; i++) min = Math.min(min, (edges[i]?.cycle ?? 0) - (edges[i - 1]?.cycle ?? 0));
  const minPulseUs = (min / cpuHz) * 1e6;
  let high = 0;
  let level: 0 | 1 = initial;
  let last = windowStart;
  for (const e of edges) {
    if (level === 1) high += e.cycle - last;
    level = e.level;
    last = e.cycle;
  }
  if (level === 1) high += windowEnd - last;
  const dutyCycle = Math.round((high / Math.max(1, windowEnd - windowStart)) * 1000) / 1000;
  const timing = { edges: edges.length, minPulseUs: Math.round(minPulseUs * 100) / 100, dutyCycle };
  if (!uart) return { ...timing, inferredBaud: null, decoded: '' };

  const raw = cpuHz / min;
  const inferredBaud = STANDARD_BAUDS.reduce((best, b) => (Math.abs(b - raw) < Math.abs(best - raw) ? b : best), STANDARD_BAUDS[0] ?? 9600);
  let decoded = '';
  let next = decodeFrom;
  const cpb = cpuHz / inferredBaud;
  for (const e of edges) {
    if (e.level !== 0 || e.cycle < next) continue;
    const frame = sampleFrame(edges, e.cycle, inferredBaud, cpuHz);
    if (!frame.framingError) decoded += frame.byte >= 32 && frame.byte < 127 ? String.fromCharCode(frame.byte) : '·';
    next = e.cycle + Math.round(9.5 * cpb);
  }
  return { ...timing, inferredBaud, decoded };
}
