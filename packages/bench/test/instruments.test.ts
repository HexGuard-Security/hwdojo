import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BenchCore } from '../src/core.ts';
import { I2cBus } from '../src/i2c.ts';
import type { BenchEvent } from '../src/protocol.ts';
import { BENCH_METERS, BOARDS } from '../src/registry.ts';
import { ToolRack, type ToolTarget } from '../src/tools.ts';
import { receive } from '../src/uart.ts';
import { BenchState, newlyMet } from '../src/view.ts';

function desk(board: string, target: Partial<ToolTarget> = {}) {
  const events: BenchEvent[] = [];
  const engine = { frequency: 1e6, millis: () => 50, cycles: () => 50_000, ...target };
  const rack = new ToolRack(BOARDS[board]!, engine, (e) => events.push(e));
  const wire = (tool: string, leads: Record<string, string | null>) => {
    for (const [lead, pad] of Object.entries(leads)) rack.attach(tool, lead, pad);
  };
  const readings = (tool: string) => events.flatMap((e) => e.type === 'meter' && e.tool === tool ? [e.volts] : []);
  const sample = () => events.findLast((e) => e.type === 'sample');
  const capture = () => {
    rack.capture('logic-analyzer');
    return events.findLast((e) => e.type === 'capture')!;
  };
  return { rack, events, wire, readings, sample, capture };
}

describe('independent multimeters', () => {
  it('updates only the meter being rewired and clears either disconnected lead', () => {
    const { wire, readings, events } = desk('hwdojo-thermostat');
    wire('multimeter', { COM: 'J5-4', V: 'J5-1' });
    wire('multimeter-2', { COM: 'J5-4', V: 'J5-3' });
    wire('multimeter-3', { COM: 'J5-4', V: 'J5-6' });
    wire('multimeter-4', { COM: 'J5-1', V: 'J5-4' });
    wire('multimeter-2', { COM: null });
    wire('multimeter-4', { V: null });
    expect(BENCH_METERS.map(readings)).toEqual([[5], [3.3, null], [1.8], [-5, null]]);
    const before = events.length;
    wire('multimeter-5', { COM: 'J5-4', V: 'J5-1' });
    wire('multimeter-3', { IN: 'J5-4', V: 'bogus' });
    expect(events).toHaveLength(before);
  });

  it('credits measurements on any meter without combining one meter’s wiring with another’s reading', () => {
    const { events, wire } = desk('hwdojo-thermostat');
    wire('multimeter', { COM: 'J5-1', V: 'J5-4' });
    wire('multimeter-2', { COM: 'J5-4', V: 'J5-3' });
    wire('multimeter-3', { COM: 'J5-4', V: 'J5-6' });
    const state = new BenchState();
    state.apply(events);
    const checks = newlyMet({
      rail: (v) => v.wiring('multimeter').COM === 'J5-4' && v.readings('multimeter').includes(1.8),
      pair: (v) => [3.3, 1.8].every((x) => v.readings('multimeter').includes(x)),
      mixed: (v) => v.wiring('multimeter').V === 'J5-3' && v.readings('multimeter').includes(1.8),
      reverse: (v) => v.readings('multimeter').includes(-5) && v.wiring('multimeter').COM === 'J5-4',
    }, state.view(), new Set());
    expect(checks).toEqual(['rail', 'pair']);
    expect(state.view().readings('multimeter')).toEqual([-5]);
    expect(state.view().readings('multimeter-3')).toEqual([1.8]);
  });

  it('bounds histories independently and clears all observations on reset', () => {
    const { capture } = desk('hwdojo-cam');
    const state = new BenchState();
    state.apply([{ type: 'meter', tool: 'multimeter', volts: 3.3, at: 0 }]);
    const snapshot = capture();
    for (let i = 0; i < 1100; i++) {
      state.apply([
        { type: 'meter', tool: 'multimeter-2', volts: i, at: i },
        { ...snapshot, decoded: String(i) },
      ]);
    }
    const view = state.view();
    expect(view.readings('multimeter')).toEqual([3.3]);
    expect(view.readings('multimeter-2')).toHaveLength(1024);
    expect(view.readings('multimeter-2').at(-1)).toBe(1099);
    expect(view.captures('logic-analyzer')).toHaveLength(128);
    expect(view.captures('logic-analyzer').at(-1)?.decoded).toBe('1099');
    state.reset();
    expect(state.view().readings('multimeter-2')).toEqual([]);
    expect(state.view().captures('logic-analyzer')).toEqual([]);
  });

  it('follows target reset on attached meters and the logic probe', () => {
    const { wire, readings, sample } = desk('hwdojo-router');
    wire('multimeter', { COM: 'J2', V: 'TP1' });
    wire('multimeter-2', { COM: 'TP1', V: 'J2' });
    wire('multimeter-3', { COM: 'J2', V: 'J4' });
    wire('logic-probe', { GND: 'J2', IN: 'TP1' });
    wire('spi-programmer', { RST: 'TP1', GND: 'U3-4' });
    expect(sample()?.level).toBe(0);
    wire('spi-programmer', { RST: null });
    expect(sample()?.level).toBe(1);
    expect(readings('multimeter')).toEqual([3.3, 0, 3.3]);
    expect(readings('multimeter-2')).toEqual([-3.3, 0, -3.3]);
    expect(readings('multimeter-3')).toEqual([3.3]);
  });
});

describe('digital instruments', () => {
  it('rejects floating inputs, missing ground, and single-ended measurements of a CAN pair', () => {
    const { wire, sample } = desk('hwdojo-securegate');
    wire('logic-probe', { IN: 'J5' });
    expect(sample()?.level).toBeNull();
    wire('logic-probe', { GND: 'J2' });
    expect(sample()).toMatchObject({ level: 1, rises: 0 });
    wire('logic-probe', { IN: 'J2' });
    expect(sample()).toMatchObject({ level: 0, rises: 0 });
    wire('logic-probe', { IN: 'J3' });
    expect(sample()?.level).toBeNull();
    wire('logic-probe', { IN: 'J5', GND: null });
    expect(sample()?.level).toBeNull();
    const node = desk('hwdojo-node');
    node.wire('frequency-counter', { GND: 'J1', IN: 'X1-4' });
    expect(node.sample()?.level).toBeNull();
  });

  it('captures all UART channels on an optional analyzer with a bounded, untruncated window', () => {
    const { rack, wire, capture, sample } = desk('hwdojo-thermostat', { frequency: 16e6, uartBaud: () => 115_200 });
    wire('logic-analyzer', { GND: 'J5-4', CH0: 'J5-1', CH1: 'J5-2', CH2: 'J5-2', CH3: 'J5-2' });
    wire('frequency-counter', { GND: 'J5-4', IN: 'J5-2' });
    expect(sample()?.rises).toBe(0);
    // Several bytes can be enqueued in the same clock cycle, but frames cannot overlap on a wire.
    for (let i = 0; i < 300; i++) rack.onDeviceTx(0x55, 100);
    const first = capture();
    expect(first.edges).toHaveLength(0);
    expect(first.measurements?.inferredBaud).toBeFalsy();
    const edges = first.channels![1]!.edges;
    expect(edges.length).toBeGreaterThan(600);
    expect(edges.every((e, i) => e.us >= 0 && e.us <= first.durationUs && (!i || e.us > edges[i - 1]!.us))).toBe(true);
    expect(first.channels!.slice(1).map((ch) => ch.edges.length)).toEqual([edges.length, edges.length, edges.length]);
    rack.capture('frequency-counter');
    expect(sample()).toMatchObject({ rises: edges.filter((e) => e.level === 1).length, durationUs: first.durationUs, level: 1 });
    wire('logic-analyzer', { CH0: 'J5-2' });
    expect(capture().measurements).toMatchObject({ edges: edges.length, inferredBaud: 115_200 });
    wire('logic-analyzer', { GND: null });
    expect(capture().channels!.every((ch) => ch.edges.length === 0)).toBe(true);
  });

  describe('UART captures that open mid-character', () => {
    const HZ = 16e6;
    /** Varied printable characters, with no short repeat that could hide a wrong decode. */
    const varied = (length: number) => Array.from({ length }, (_, i) => String.fromCharCode(33 + ((i * 37) % 94))).join('');
    /** The Camera's console on CH0. */
    function consoleAt(baud: number) {
      const target = { frequency: HZ, uartBaud: () => baud };
      const { rack, wire, capture } = desk('hwdojo-cam', target);
      wire('logic-analyzer', { GND: 'P3', CH0: 'P2' });
      const send = (text: string, cycle = 0) => {
        for (const c of text) rack.onDeviceTx(c.charCodeAt(0), cycle);
      };
      return { rack, target, send, capture };
    }

    it('decodes an exact ending of a long unbroken message, whichever character the window cuts', () => {
      // The last 19 ms before the final edge: whole characters that fit at each baud rate.
      for (const [baud, whole] of [[4800, 9], [9600, 18], [19_200, 36], [115_200, 218]] as const) {
        for (let length = whole + 1; length <= whole + 60; length++) {
          const { send, capture } = consoleAt(baud);
          const text = varied(length);
          send(text);
          expect(capture().measurements, `${length} characters at ${baud} baud`).toMatchObject({ inferredBaud: baud, decoded: text.slice(-whole) });
        }
      }
    });

    it('decodes an exact ending wherever in a character the window opens', () => {
      // The window is placed from the last edge, so message length alone always cuts a character at the
      // same bit. A pause of a few bits near the end moves the cut through every bit.
      for (let pause = 0; pause < 10; pause++) {
        for (let length = 40; length < 60; length++) {
          const { send, capture } = consoleAt(9600);
          const text = varied(length);
          send(text.slice(0, -8));
          send(text.slice(-8), Math.round(((length - 8) * 10 + pause) * (HZ / 9600)));
          expect(capture().measurements, `${length} characters, ${pause} bit pause`).toMatchObject({ inferredBaud: 9600, decoded: text.slice(pause < 4 ? -18 : -17) });
        }
      }
    });

    it('decodes a message shorter than the window in full', () => {
      for (let length = 1; length <= 18; length++) {
        const { send, capture } = consoleAt(9600);
        send(varied(length));
        expect(capture().measurements?.decoded).toBe(varied(length));
      }
    });

    it('decodes nothing when one character outlasts the window', () => {
      const { send, capture } = consoleAt(300);
      send('UUUU');
      expect(capture().measurements).toMatchObject({ edges: 6, decoded: '' });
    });

    it('forgets earlier characters on a target reset', () => {
      const { rack, target, send, capture } = consoleAt(9600);
      // The new CPU counts from zero, so a leftover start time would fall after the whole new message.
      send(varied(60), HZ);
      rack.retarget({ ...target, millis: () => 0, cycles: () => 0 });
      send('login: ');
      expect(capture().measurements?.decoded).toBe('login: ');
    });
  });

  describe('bytes the UART adapter receives', () => {
    /** The Camera's console: what the adapter shows for these bytes at its own baud rate. */
    function show(bytes: number[], baud = 115_200) {
      const { rack, events, wire } = desk('hwdojo-cam', { frequency: 16e6, uartBaud: () => 115_200 });
      wire('uart-adapter', { GND: 'P3', RX: 'P2' });
      rack.set('uart-adapter', 'baud', baud);
      for (const byte of bytes) rack.onDeviceTx(byte, 0);
      return events.flatMap((e) => e.type === 'serial' && e.port === 'uart-adapter' ? [e.text] : []).join('');
    }
    const codes = (text: string) => [...text].map((c) => c.charCodeAt(0));

    it('passes tabs and colour codes unchanged', () => {
      expect(show([9, 27])).toBe('\t\x1b');
      const text = 'pin\tlevel\r\n\x1b[31mP2\x1b[0m\t1\r\n';
      expect(show(codes(text))).toBe(text);
    });

    it('still passes line feed, carriage return and backspace', () => {
      expect(show([10, 13, 8])).toBe('\n\r\b');
    });

    it('shows every other unprintable byte as a middle dot', () => {
      const passed = [8, 9, 10, 13, 27];
      const others = Array.from({ length: 256 }, (_, i) => i).filter((b) => (b < 32 || b > 126) && !passed.includes(b));
      expect(others).toEqual(expect.arrayContaining([0, 7, 127, 200]));
      expect(show(others)).toBe('·'.repeat(others.length));
    });

    it('shows a broken frame as a middle dot, even for a printable character', () => {
      // At twice the device's baud rate, the adapter finds a low data bit of the "f" where it expects the stop bit.
      const byte = 'f'.charCodeAt(0);
      expect(receive(byte, 115_200, 230_400, 16e6)).toBeNull();
      expect(show([byte], 230_400)).toBe('·');
    });
  });

  describe('text typed into the UART adapter', () => {
    /** The Camera's console, recording each byte that arrives on its RX pin. */
    function typist(leads: Record<string, string>) {
      const got: number[] = [];
      const { rack, wire } = desk('hwdojo-cam', { frequency: 16e6, uartBaud: () => 115_200, writeRx: (bytes) => got.push(...bytes) });
      wire('uart-adapter', leads);
      rack.set('uart-adapter', 'baud', 115_200);
      const type = (text: string) => {
        got.length = 0;
        rack.input('uart-adapter', text);
        return [...got];
      };
      return { rack, type };
    }
    const LEADS = { GND: 'P3', RX: 'P2', TX: 'P1' };

    it('sends ASCII and Enter as one byte each', () => {
      expect(typist(LEADS).type('root\r')).toEqual([0x72, 0x6f, 0x6f, 0x74, 0x0d]);
    });

    it('sends other characters as all their UTF-8 bytes, in order', () => {
      const { type } = typist(LEADS);
      expect(type('é')).toEqual([0xc3, 0xa9]);
      expect(type('€')).toEqual([0xe2, 0x82, 0xac]);
      expect(type('🔧')).toEqual([0xf0, 0x9f, 0x94, 0xa7]);
      expect(type('aé€🔧\r')).toEqual([0x61, 0xc3, 0xa9, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x94, 0xa7, 0x0d]);
    });

    it('still garbles or drops bytes at the wrong baud rate', () => {
      const { rack, type } = typist(LEADS);
      rack.set('uart-adapter', 'baud', 9600);
      const sent = [0xc3, 0xa9, 0xe2, 0x82, 0xac];
      expect(type('é€')).toEqual(sent.map((b) => receive(b, 9600, 115_200, 16e6)).filter((b) => b !== null));
      expect(type('é€')).not.toEqual(sent);
    });

    it('sends nothing without the ground lead', () => {
      expect(typist({ RX: 'P2', TX: 'P1' }).type('root é€🔧\r')).toEqual([]);
    });
  });

  it('uses the same bus burst as the analyzer without changing its decoder', () => {
    const bus = new I2cBus([]);
    const { rack, wire, capture, sample } = desk('hwdojo-keypad', { i2cBus: () => bus });
    bus.start(false);
    bus.connect(0x50, false);
    bus.stop();
    wire('logic-analyzer', { GND: 'U2-4', CH0: 'U2-5', CH1: 'U2-6' });
    wire('frequency-counter', { GND: 'U2-4', IN: 'U2-6' });
    expect(sample()).toMatchObject({ level: 1, rises: 10 });
    expect(capture().decoder).toBe('uart');
    rack.set('logic-analyzer', 'decoder', 1);
    const busTrace = capture();
    expect(sample()?.durationUs).toBe(busTrace.durationUs);
    expect(sample()?.rises).toBe(busTrace.channels![1]!.edges.filter((e) => e.level === 1).length);
  });

  it('coalesces live UART bursts, tracks only attached channels and never replays a manual capture', () => {
    const { rack, events, wire, capture } = desk('hwdojo-cam');
    const count = () => events.filter((e) => e.type === 'capture').length;
    const samples = () => events.filter((e) => e.type === 'sample').length;
    wire('logic-analyzer', { GND: 'P3', CH3: 'P2' });
    wire('frequency-counter', { GND: 'P3', IN: 'P2' });
    wire('logic-probe', { GND: 'P3', IN: 'P2' });
    rack.onDeviceTx(0x55, 10);
    rack.set('logic-analyzer', 'follow', 1);
    rack.advance(350);
    expect(count()).toBe(0);
    expect(samples()).toBe(6); // two initial wiring samples per tool, then one fresh sample each
    for (let i = 0; i < 10; i++) {
      rack.onDeviceTx(0x55, 1200 * (i + 1));
      rack.advance(100);
    }
    expect(count()).toBe(2);
    expect(samples()).toBe(10);
    expect(capture().channels![3]!.edges.length).toBeGreaterThan(0);
    rack.advance(350);
    rack.advance(350);
    expect(count()).toBe(3);
    expect(samples()).toBe(12);
    wire('logic-analyzer', { GND: null });
    rack.onDeviceTx(0x55, 20_000);
    rack.advance(350);
    wire('logic-analyzer', { GND: 'P3', CH3: 'P4' });
    rack.onDeviceTx(0x55, 25_000);
    rack.advance(350);
    wire('logic-analyzer', { CH3: 'P2' });
    rack.set('logic-analyzer', 'decoder', 1);
    rack.onDeviceTx(0x55, 30_000);
    rack.advance(350);
    rack.set('logic-analyzer', 'decoder', 0);
    rack.set('logic-analyzer', 'follow', 0);
    rack.onDeviceTx(0x55, 35_000);
    rack.advance(350);
    expect(count()).toBe(3);
  });

  it('refreshes on new I2C traffic after the transaction history fills and stops after disconnect', () => {
    const bus = new I2cBus([]);
    const { rack, wire, events } = desk('hwdojo-keypad', { i2cBus: () => bus });
    wire('logic-analyzer', { GND: 'U2-4', CH0: 'U2-5', CH1: 'U2-6' });
    rack.set('logic-analyzer', 'decoder', 1);
    rack.set('logic-analyzer', 'follow', 1);
    wire('logic-probe', { GND: 'U2-4', IN: 'U2-6' });
    for (let i = 0; i < 35; i++) {
      bus.start(false);
      bus.connect(0x50, false);
      bus.stop();
      rack.advance(350);
    }
    rack.advance(350);
    expect(events.filter((e) => e.type === 'capture')).toHaveLength(35);
    expect(events.filter((e) => e.type === 'sample')).toHaveLength(37);
    wire('logic-probe', { IN: null });
    bus.start(false);
    bus.stop();
    rack.advance(350);
    expect(events.filter((e) => e.type === 'sample')).toHaveLength(38);
  });

  describe('I2C sniff across the bus log’s 64-entry cap', () => {
    const LEADS = { GND: 'U2-4', SDA: 'U2-5', SCL: 'U2-6' };
    function sniffer() {
      const bus = new I2cBus([]);
      const { rack, wire, events } = desk('hwdojo-keypad', { i2cBus: () => bus });
      /** One finished transaction per address; with no devices on the bus, each is a NACK. */
      const talk = (address: number, times = 1) => {
        for (let i = 0; i < times; i++) {
          bus.start(false);
          bus.connect(address, false);
          bus.stop();
        }
      };
      /** The transaction lines one sniff prints. */
      const sniff = () => {
        const from = events.length;
        rack.input('i2c-adapter', 'sniff');
        const text = events.slice(from).flatMap((e) => e.type === 'serial' && e.port === 'i2c-adapter' ? [e.text] : []).join('');
        const lines = text.split('\n').filter((l) => /^S 0x/.test(l));
        expect(text.includes('No traffic yet')).toBe(lines.length === 0);
        return lines;
      };
      return { bus, wire, talk, sniff };
    }
    const line = (address: number) => `S 0x${address.toString(16)} W NACK P`;

    it('shows only traffic from after the wiring, however much came before or since', () => {
      const { bus, wire, talk, sniff } = sniffer();
      talk(0x20, 70);
      wire('i2c-adapter', LEADS);
      expect(sniff()).toEqual([]);
      talk(0x21);
      expect(sniff()).toEqual([line(0x21)]);
      talk(0x22, 70);
      talk(0x23);
      expect(bus.log).toHaveLength(64);
      expect(sniff()).toEqual([...Array<string>(7).fill(line(0x22)), line(0x23)]);
    });

    it('hides no newer traffic when wired shortly before the log fills', () => {
      const { wire, talk, sniff } = sniffer();
      talk(0x20, 62);
      wire('i2c-adapter', LEADS);
      for (const address of [0x21, 0x22, 0x23, 0x24]) talk(address);
      expect(sniff()).toEqual([0x21, 0x22, 0x23, 0x24].map(line));
    });

    it('starts again from now when a lead moves', () => {
      const { wire, talk, sniff } = sniffer();
      wire('i2c-adapter', LEADS);
      talk(0x20, 70);
      expect(sniff()).toHaveLength(8);
      wire('i2c-adapter', { SDA: null });
      talk(0x21);
      wire('i2c-adapter', { SDA: LEADS.SDA });
      expect(sniff()).toEqual([]);
      talk(0x22);
      expect(sniff()).toEqual([line(0x22)]);
    });
  });

  it('captures a simulated SPI clock burst and counts its rising edges', () => {
    const chip = { select() {}, transfer: () => 0, size: 100 };
    const { rack, wire, sample } = desk('hwdojo-router', { spiFlash: () => chip });
    wire('spi-programmer', { GND: 'U3-4', VCC: 'U3-8', CLK: 'U3-6', CS: 'U3-1', MOSI: 'U3-5', MISO: 'U3-2' });
    wire('frequency-counter', { GND: 'J2', IN: 'U3-6' });
    rack.input('spi-programmer', 'flashrom -p ch341a_spi');
    rack.advance(350);
    expect(sample()).toMatchObject({ level: 0, rises: 32 });
  });

  describe('SPI captures of long transactions', () => {
    const LEADS = { GND: 'J2', CH0: 'U3-1', CH1: 'U3-6', CH2: 'U3-5', CH3: 'U3-2' };
    const ID = [0x9f, 0, 0, 0];
    const REPLY = [0, 0xef, 0x40, 0x15];
    const CHIP_ID = 'CS↓ 0x9f/0x00 0x00/0xef 0x00/0x40 0x00/0x15 CS↑';
    /** A read command and address, then zeros, as the wires carry the first 16 bytes. */
    const CUT = `CS↓ 0x03/0x00${' 0x00/0x00'.repeat(15)} CS↑`;
    /** The Router's flash chip on a clip, answering the ID command and reading as zeros. */
    function flash(size: number) {
      let sent: number[] = [];
      const chip = {
        size,
        select() { sent = []; },
        transfer(out: number) {
          sent.push(out);
          return sent[0] === ID[0] ? REPLY[sent.length - 1]! : 0;
        },
      };
      const { rack, wire, capture } = desk('hwdojo-router', { spiFlash: () => chip });
      wire('spi-programmer', { GND: 'U3-4', VCC: 'U3-8', CLK: 'U3-6', CS: 'U3-1', MOSI: 'U3-5', MISO: 'U3-2', RST: 'TP1' });
      wire('logic-analyzer', LEADS);
      rack.set('logic-analyzer', 'decoder', 2);
      const detect = () => rack.input('spi-programmer', 'flashrom -p ch341a_spi');
      const read = () => rack.input('spi-programmer', 'flashrom -p ch341a_spi -r dump.bin');
      return { rack, wire, capture, detect, read };
    }

    it('says nothing about short transactions', () => {
      const { capture, detect } = flash(100);
      expect(capture()).not.toHaveProperty('shortened');
      detect();
      detect();
      const event = capture();
      expect(event.decoded).toBe(`${CHIP_ID} ${CHIP_ID}`);
      expect(event).not.toHaveProperty('shortened');
    });

    it('treats exactly 16 bytes as whole, and 17 as shortened', () => {
      // The read command and its address are 4 bytes; the chip's contents are the rest.
      const whole = flash(12);
      whole.read();
      const cut = flash(13);
      cut.read();
      expect(whole.capture()).not.toHaveProperty('shortened');
      expect(cut.capture().shortened).toEqual([{ transaction: 2, shown: 16, total: 17 }]);
      expect(cut.capture().decoded).toBe(whole.capture().decoded);
    });

    it('gives the real total of either or both transactions, leaving the trace as it was', () => {
      const { rack, capture, detect, read } = flash(1000);
      read();
      const event = capture();
      expect(event.shortened).toEqual([{ transaction: 2, shown: 16, total: 1004 }]);
      expect(event.decoded).toBe(`${CHIP_ID} ${CUT}`);
      expect(event.annotations).toHaveLength(6 + 18);
      expect(event.channels![1]!.edges).toHaveLength((4 + 16) * 8 * 2);
      detect();
      expect(capture().shortened).toEqual([{ transaction: 1, shown: 16, total: 1004 }]);
      // flashrom always reads the ID first, so two long transfers in a row need the recorder itself.
      const chip = rack['recorded']({ size: 0, select() {}, transfer: () => 0 })!;
      for (const total of [20, 30]) {
        chip.select(true);
        for (let i = 0; i < total; i++) chip.transfer(0);
        chip.select(false);
      }
      expect(capture().shortened).toEqual([{ transaction: 1, shown: 16, total: 20 }, { transaction: 2, shown: 16, total: 30 }]);
    });

    it('reveals nothing without the SPI decoder, ground, CS on CH0 and CLK on CH1', () => {
      const { rack, wire, capture, read } = flash(1000);
      read();
      for (const wrong of [{ GND: null }, { GND: 'U3-8' }, { CH0: null }, { CH1: null }, { CH0: 'U3-6', CH1: 'U3-1' }, { CH0: 'U3-5' }, { CH1: 'U3-2' }]) {
        wire('logic-analyzer', wrong);
        expect(capture(), JSON.stringify(wrong)).not.toHaveProperty('shortened');
        wire('logic-analyzer', LEADS);
        expect(capture().shortened).toHaveLength(1);
      }
      for (const decoder of [0, 1, 3]) {
        rack.set('logic-analyzer', 'decoder', decoder);
        expect(capture()).not.toHaveProperty('shortened');
      }
      // The data lines aren't needed to count bytes.
      rack.set('logic-analyzer', 'decoder', 2);
      wire('logic-analyzer', { CH2: null, CH3: null });
      expect(capture().shortened).toHaveLength(1);
    });
  });

  it('samples only the most recent Wiegand frame', () => {
    const { rack, wire, sample } = desk('hwdojo-door');
    wire('logic-probe', { GND: 'X1-3', IN: 'X1-4' });
    for (const t of [10, 30_000, 32_000]) {
      rack.onWiegand(0, 0, t);
      rack.onWiegand(0, 1, t + 50);
    }
    rack.advance(350);
    expect(sample()).toMatchObject({ level: 1, rises: 2, durationUs: 3050 });
  });

  it('follows real D13 LED transitions and D1 serial activity on the Uno while preserving USB', () => {
    const data = readFileSync(new URL('../../../content/labs/blink-serial/firmware/blink_serial.hex', import.meta.url), 'utf8');
    const core = new BenchCore();
    core.handle({ type: 'boot', board: 'arduino-uno', firmware: { format: 'hex', data } });
    const wire = (tool: string, lead: string, pad: string) => core.handle({ type: 'attach', tool, lead, pad });
    wire('multimeter-4', 'COM', 'GND');
    wire('multimeter-4', 'V', 'D13');
    wire('logic-probe', 'GND', 'GND');
    wire('logic-probe', 'IN', 'D13');
    wire('logic-analyzer', 'GND', 'GND');
    wire('logic-analyzer', 'CH0', 'D13');
    core.handle({ type: 'set', tool: 'logic-analyzer', key: 'follow', value: 1 });
    core.advance(1200);
    const events = core.drain();
    const led = events.filter((e) => e.type === 'led');
    expect(led.length).toBeGreaterThanOrEqual(3);
    expect(events.filter((e) => e.type === 'meter').map((e) => e.volts)).toEqual([0, ...led.map((e) => e.on ? 5 : 0)]);
    expect(events.filter((e) => e.type === 'sample').map((e) => e.level)).toEqual([null, 0, ...led.map((e) => e.on ? 1 : 0)]);
    const blink = events.find((e) => e.type === 'capture')!;
    expect(blink.measurements).toMatchObject({ inferredBaud: null, decoded: '', edges: led.length });
    expect(blink.edges.map((e) => e.level)).toEqual(led.map((e) => e.on ? 1 : 0));
    expect(events.some((e) => e.type === 'serial' && e.port === 'usb' && e.text.includes('hello'))).toBe(true);
    wire('logic-analyzer', 'CH0', 'D1');
    core.handle({ type: 'capture', tool: 'logic-analyzer' });
    expect(core.drain().find((e) => e.type === 'capture')?.measurements).toMatchObject({ inferredBaud: 9600 });
  });
});
