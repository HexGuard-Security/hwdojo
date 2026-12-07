/**
 * The logic analyzer's I2C and SPI side. The buses record each transaction as it happens (with its
 * time); here those become the levels the wires really carried, and decoders read the levels back,
 * as a real analyzer's protocol decoders do. A decoder sees only edges: wire it to the wrong pads
 * and it decodes nothing, or nonsense.
 */

export type Level = 0 | 1;
export interface Edge {
  us: number;
  level: Level;
}

/** One I2C transaction as the bus saw it: START, the address byte, data bytes and acknowledgements, STOP. */
export type I2cItem = { kind: 'start' } | { kind: 'restart' } | { kind: 'stop' } | { kind: 'byte'; value: number; ack: boolean };
export interface I2cTransaction {
  atUs: number;
  items: I2cItem[];
}

/** One SPI transaction: chip select low, bytes out (MOSI) and in (MISO), chip select high. */
export interface SpiTransaction {
  atUs: number;
  mosi: number[];
  miso: number[];
  /** Bytes clocked in all (a long read keeps only its first bytes). */
  total: number;
}

/** A decoded mark under the trace. */
export interface Annotation {
  us: number;
  label: string;
}

class Line {
  edges: Edge[] = [];
  level: Level;
  constructor(level: Level) {
    this.level = level;
  }
  set(us: number, level: Level) {
    if (level === this.level) return;
    this.level = level;
    this.edges.push({ us, level });
  }
}

/** I2C at standard mode (100 kHz): SDA changes while SCL is low; START and STOP are SDA moving while SCL is high. */
export function i2cWaves(transactions: I2cTransaction[], startUs: number, kHz = 100): { sda: Edge[]; scl: Edge[]; endUs: number } {
  const half = 1000 / kHz / 2;
  const sda = new Line(1);
  const scl = new Line(1);
  let t = startUs;
  const bit = (b: Level) => {
    sda.set(t, b);
    t += half / 2;
    scl.set(t, 1);
    t += half;
    scl.set(t, 0);
    t += half / 2;
  };
  for (const tx of transactions) {
    for (const item of tx.items) {
      if (item.kind === 'start') {
        sda.set(t, 0);
        t += half;
        scl.set(t, 0);
        t += half / 2;
      } else if (item.kind === 'restart') {
        sda.set(t, 1);
        t += half / 2;
        scl.set(t, 1);
        t += half / 2;
        sda.set(t, 0);
        t += half / 2;
        scl.set(t, 0);
        t += half / 2;
      } else if (item.kind === 'stop') {
        sda.set(t, 0);
        t += half / 2;
        scl.set(t, 1);
        t += half / 2;
        sda.set(t, 1);
        t += half * 2;
      } else {
        for (let i = 7; i >= 0; i--) bit(((item.value >> i) & 1) as Level);
        bit(item.ack ? 0 : 1);
      }
    }
    t += half * 4; // bus idle between transactions
  }
  return { sda: sda.edges, scl: scl.edges, endUs: t };
}

/** SPI mode 0 at 1 MHz: data set while CLK is low, sampled on its rising edge, most significant bit first. */
export function spiWaves(transactions: SpiTransaction[], startUs: number, kHz = 1000): { cs: Edge[]; clk: Edge[]; mosi: Edge[]; miso: Edge[]; endUs: number } {
  const half = 1000 / kHz / 2;
  const cs = new Line(1);
  const clk = new Line(0);
  const mosi = new Line(0);
  const miso = new Line(1);
  let t = startUs;
  for (const tx of transactions) {
    cs.set(t, 0);
    t += half;
    tx.mosi.forEach((out, n) => {
      const back = tx.miso[n] ?? 0xff;
      for (let i = 7; i >= 0; i--) {
        mosi.set(t, ((out >> i) & 1) as Level);
        miso.set(t, ((back >> i) & 1) as Level);
        t += half;
        clk.set(t, 1);
        t += half;
        clk.set(t, 0);
      }
    });
    t += half;
    cs.set(t, 1);
    miso.set(t, 1);
    t += half * 6;
  }
  return { cs: cs.edges, clk: clk.edges, mosi: mosi.edges, miso: miso.edges, endUs: t };
}

/** Every edge of several lines in time order, with each line's level just after it. */
function timeline(lines: { edges: Edge[]; idle: Level }[]) {
  const events = lines.flatMap((l, i) => l.edges.map((e) => ({ ...e, line: i })));
  events.sort((a, b) => a.us - b.us || a.line - b.line);
  const levels = lines.map((l) => l.idle);
  return events.map((e) => {
    const before = levels[e.line]!;
    levels[e.line] = e.level;
    return { ...e, before, levels: [...levels] };
  });
}

const hex = (b: number) => `0x${b.toString(16).padStart(2, '0')}`;

/** Decodes I2C from SDA and SCL edges: START/STOP conditions, then 9-bit frames sampled on SCL rising. */
export function decodeI2c(sda: Edge[], scl: Edge[], idle: { sda: Level; scl: Level } = { sda: 1, scl: 1 }): Annotation[] {
  const out: Annotation[] = [];
  let bits: number[] = [];
  let frameStart = 0;
  let afterStart = false;
  let started = false;
  for (const e of timeline([
    { edges: sda, idle: idle.sda },
    { edges: scl, idle: idle.scl },
  ])) {
    const [sdaLevel, sclLevel] = e.levels as [Level, Level];
    if (e.line === 0 && sclLevel === 1) {
      // SDA moving while SCL is high: a condition, not data.
      if (e.level === 0) {
        out.push({ us: e.us, label: started ? 'Sr' : 'S' });
        started = true;
        afterStart = true;
      } else if (started) {
        out.push({ us: e.us, label: 'P' });
        started = false;
      }
      bits = [];
      continue;
    }
    if (e.line === 1 && e.level === 1 && started) {
      if (bits.length === 0) frameStart = e.us;
      bits.push(sdaLevel);
      if (bits.length === 9) {
        const value = bits.slice(0, 8).reduce((v, b) => (v << 1) | b, 0);
        const ack = bits[8] === 0 ? 'ACK' : 'NACK';
        out.push({ us: frameStart, label: afterStart ? `${hex(value >> 1)} ${value & 1 ? 'R' : 'W'} ${ack}` : `${hex(value)} ${ack}` });
        afterStart = false;
        bits = [];
      }
    }
  }
  return out;
}

/** Decodes SPI mode 0 from CS, CLK, MOSI and MISO edges: bytes while CS is low, sampled on CLK rising. */
export function decodeSpi(cs: Edge[], clk: Edge[], mosi: Edge[], miso: Edge[], idle: { cs: Level; clk: Level; mosi: Level; miso: Level } = { cs: 1, clk: 0, mosi: 0, miso: 1 }): Annotation[] {
  const out: Annotation[] = [];
  let outBits: number[] = [];
  let inBits: number[] = [];
  let byteStart = 0;
  for (const e of timeline([
    { edges: cs, idle: idle.cs },
    { edges: clk, idle: idle.clk },
    { edges: mosi, idle: idle.mosi },
    { edges: miso, idle: idle.miso },
  ])) {
    const [csLevel, , mosiLevel, misoLevel] = e.levels as [Level, Level, Level, Level];
    if (e.line === 0) {
      out.push({ us: e.us, label: e.level === 0 ? 'CS↓' : 'CS↑' });
      outBits = [];
      inBits = [];
      continue;
    }
    if (e.line === 1 && e.level === 1 && csLevel === 0) {
      if (outBits.length === 0) byteStart = e.us;
      outBits.push(mosiLevel);
      inBits.push(misoLevel);
      if (outBits.length === 8) {
        const o = outBits.reduce((v, b) => (v << 1) | b, 0);
        const i = inBits.reduce((v, b) => (v << 1) | b, 0);
        out.push({ us: byteStart, label: `${hex(o)}/${hex(i)}` });
        outBits = [];
        inBits = [];
      }
    }
  }
  return out;
}

/** The decoded marks as one line of text, as an analyzer's protocol list shows them. */
/**
 * Wiegand: each low pulse is one bit, a 0 on D0 (CH0) or a 1 on D1 (CH1), marked where it starts.
 * The marks are just the bits, in order; the format (26-bit H10301 and others) is the Learner's to read.
 */
export function decodeWiegand(d0: Edge[], d1: Edge[]): Annotation[] {
  const falls = (edges: Edge[], bit: string) => edges.filter((e) => e.level === 0).map((e) => ({ us: e.us, label: bit }));
  return [...falls(d0, '0'), ...falls(d1, '1')].sort((a, b) => a.us - b.us);
}

export const decodedText = (marks: Annotation[]) => marks.map((m) => m.label).join(' ');
