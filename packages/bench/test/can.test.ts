import { describe, expect, it } from 'vitest';
import { CanAdapter, CanBus, Gateway, Mcp2515 } from '../src/can.ts';
import type { BenchEvent } from '../src/protocol.ts';

// CAN on the Bench (#286): the MCP2515 model as firmware drives it, the bus, the gateway and the adapter.

/** Runs one SPI instruction (CS low, bytes, CS high) and returns what came back. */
const spi = (chip: Mcp2515, ...bytes: number[]) => {
  chip.select(true);
  const back = bytes.map((b) => chip.transfer(b));
  chip.select(false);
  return back;
};

/** Configure for 250 kbit/s from 16 MHz (BRP 1, 16 TQ) and go to normal mode, as the firmware will. */
const start = (chip: Mcp2515) => {
  spi(chip, 0xc0);
  spi(chip, 0x02, 0x28, 0x05, 0xf1, 0x01); // CNF3, CNF2, CNF1 in one sequential write
  spi(chip, 0x02, 0x0f, 0x00); // CANCTRL: normal mode
};

function adapterOn(bus: CanBus, wiring: 'ok' | 'swapped' | 'open' = 'ok') {
  const out: string[] = [];
  let wired = wiring;
  const adapter = new CanAdapter({
    tool: 'can-adapter',
    bus: () => bus,
    wiring: () => wired,
    emit: (e: BenchEvent) => {
      if (e.type === 'serial') out.push(e.text);
    },
    millis: () => 0,
  });
  const rewire = (to: typeof wiring) => {
    wired = to;
  };
  /** What `ip -details link show can0` prints now, without the earlier output. */
  const details = () => {
    const from = out.length;
    adapter.command('ip -details link show can0');
    return out.slice(from).join('');
  };
  return { adapter, text: () => out.join(''), rewire, details };
}

describe('the MCP2515 model', () => {
  it('resets into configuration mode and reads its registers back', () => {
    const chip = new Mcp2515(new CanBus());
    spi(chip, 0xc0);
    expect(spi(chip, 0x03, 0x0e, 0)[2]).toBe(0x80); // CANSTAT: configuration mode
    spi(chip, 0x02, 0x2a, 0x55);
    expect(spi(chip, 0x03, 0x2a, 0)[2]).toBe(0x55);
    spi(chip, 0x05, 0x2a, 0x0f, 0x00); // bit modify: clear the low nibble
    expect(spi(chip, 0x03, 0x2a, 0)[2]).toBe(0x50);
  });

  it('takes its bitrate from CNF1–CNF3 and puts it on the bus in normal mode', () => {
    const bus = new CanBus();
    const chip = new Mcp2515(bus);
    start(chip);
    expect(chip.bitrate()).toBe(250_000);
    expect(bus.bitrate).toBe(250_000);
    expect(spi(chip, 0x03, 0x0e, 0)[2]! >> 5).toBe(0);
  });

  it('sends a loaded TX buffer on RTS, and receives into RXB0 then RXB1', () => {
    const bus = new CanBus();
    const chip = new Mcp2515(bus);
    const heard: number[][] = [];
    bus.attach({ receive: (f) => heard.push([f.id, ...f.data]) });
    start(chip);
    spi(chip, 0x40, 0x20, 0x20, 0, 0, 2); // TXB0: ID 0x101 (SIDH 0x20, SIDL 0x20), DLC 2
    spi(chip, 0x41, 0xab, 0xcd);
    spi(chip, 0x81);
    expect(heard).toEqual([[0x101, 0xab, 0xcd]]);
    expect(spi(chip, 0xa0, 0)[1]! & 0x08).toBe(0x08); // TX0IF

    bus.send(null, 0x6a0, [1]);
    bus.send(null, 0x6a0, [2]);
    expect(spi(chip, 0xa0, 0)[1]! & 0x03).toBe(0x03);
    const rx0 = spi(chip, 0x90, 0, 0, 0, 0, 0, 0);
    expect([((rx0[1]! << 3) | (rx0[2]! >> 5)), rx0[5], rx0[6]]).toEqual([0x6a0, 1, 1]);
    expect(spi(chip, 0xa0, 0)[1]! & 0x03).toBe(0x02); // RXB0 freed when CS rose
    const rx1 = spi(chip, 0x96, 0);
    expect(rx1[1]).toBe(2);
  });

  it('ignores the bus in configuration mode', () => {
    const bus = new CanBus();
    const chip = new Mcp2515(bus);
    spi(chip, 0xc0);
    bus.send(null, 0x123, [1]);
    expect(spi(chip, 0xa0, 0)[1]).toBe(0);
  });
});

describe('the gateway', () => {
  it('polls with 6A0#01 every second once the node is on the bus', () => {
    const bus = new CanBus();
    const gw = new Gateway(bus);
    gw.tick(5000);
    expect(bus.log).toHaveLength(0);
    bus.bitrate = 250_000;
    gw.tick(5000);
    gw.tick(5500);
    gw.tick(6000);
    expect(bus.log.map((f) => [f.id, ...f.data])).toEqual([
      [0x6a0, 1],
      [0x6a0, 1],
    ]);
  });
});

describe('the CAN adapter', () => {
  it('dumps frames at the right bitrate, filtered, and stops on the next command', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, text } = adapterOn(bus);
    adapter.command('candump can0');
    expect(text()).toContain('Network is down');
    adapter.command('ip link set can0 up type can bitrate 250000');
    adapter.command('candump can0,6A0:7FF');
    bus.send(null, 0x101, [1, 2]);
    bus.send(null, 0x6a0, [1]);
    expect(text()).toContain('  can0  6A0   [1]  01');
    expect(text()).not.toContain('can0  101');
    adapter.command('stop');
    adapter.command('ip -details link show can0');
    expect(text()).toContain('^C');
    expect(text()).toContain('can state ERROR-ACTIVE (berr-counter tx 0 rx 0)');
    expect(text()).toContain('bitrate 250000');
  });

  it('at the wrong bitrate hears only errors and goes error-passive; it must come down to change', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, text } = adapterOn(bus);
    adapter.command('ip link set can0 up type can bitrate 500000');
    adapter.command('candump can0');
    for (let i = 0; i < 20; i++) bus.send(null, 0x101, [i]);
    expect(text()).not.toContain('can0  101');
    adapter.command('ip -details link show can0');
    expect(text()).toContain('ERROR-PASSIVE');
    adapter.command('ip link set can0 type can bitrate 250000');
    expect(text()).toContain('Device or resource busy');
    adapter.command('ip link set can0 down');
    adapter.command('ip link set can0 up type can bitrate 250000');
    adapter.command('candump can0 -n 1');
    bus.send(null, 0x101, [7]);
    bus.send(null, 0x101, [8]);
    expect(text()).toContain('can0  101   [1]  07');
    expect(text()).not.toContain('[1]  08');
  });

  it('with CANH and CANL swapped hears nothing and its frames never arrive', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const heard: number[] = [];
    bus.attach({ receive: (f) => heard.push(f.id) });
    const { adapter, text } = adapterOn(bus, 'swapped');
    adapter.command('ip link set can0 up type can bitrate 250000');
    adapter.command('cansend can0 6A0#02');
    expect(heard).toEqual([]);
    adapter.command('ip -details link show can0');
    expect(text()).toContain('berr-counter tx 8');
  });

  it('sends frames onto the bus when wired and at the bitrate', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const heard: number[][] = [];
    bus.attach({ receive: (f) => heard.push([f.id, ...f.data]) });
    const { adapter, text } = adapterOn(bus);
    adapter.command('ip link set can0 up type can bitrate 250000');
    adapter.command('cansend can0 6A0#0203');
    adapter.command('cansend can0 800#00');
    adapter.command('cansend can0 6A0#zz');
    expect(heard).toEqual([[0x6a0, 2, 3]]);
    expect(text()).toContain('standard IDs go up to 7FF');
    expect(text()).toContain('Usage: cansend');
  });

  it('goes bus-off after 32 failed sends, and restarts with its error counters clear', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const heard: number[][] = [];
    bus.attach({ receive: (f) => heard.push([f.id, ...f.data]) });
    const { adapter, text, rewire, details } = adapterOn(bus, 'swapped');
    adapter.command('ip link set can0 up type can bitrate 250000');
    bus.send(null, 0x101, [1]); // an error heard, so the receive counter has something to clear too
    heard.length = 0;
    for (let i = 0; i < 31; i++) adapter.command('cansend can0 6A0#01');
    expect(details()).toContain('can state ERROR-PASSIVE (berr-counter tx 248 rx 32)');
    expect(text()).not.toContain('bus-off');
    adapter.command('cansend can0 6A0#01');
    expect(text()).toContain('write: Network is down (the adapter went bus-off)');
    expect(details()).toContain('can state BUS-OFF (berr-counter tx 256 rx 32)');
    expect(heard).toEqual([]);

    rewire('ok');
    adapter.command('ip link set can0 up type can bitrate 250000');
    expect(details()).toContain('can state ERROR-ACTIVE (berr-counter tx 0 rx 0)');
    adapter.command('cansend can0 6A0#02');
    expect(heard).toEqual([[0x6a0, 2]]);
  });

  it('counts from 0 again when it restarts after bus-off with the fault still there', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, details } = adapterOn(bus, 'swapped');
    adapter.command('ip link set can0 up type can bitrate 250000');
    for (let i = 0; i < 32; i++) adapter.command('cansend can0 6A0#01');
    adapter.command('ip link set can0 up'); // keeps the bitrate it had
    adapter.command('cansend can0 6A0#01');
    expect(details()).toContain('can state ERROR-ACTIVE (berr-counter tx 8 rx 0)');
  });

  it('keeps its error counters when told to come up while already up', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, rewire, details } = adapterOn(bus, 'swapped');
    adapter.command('ip link set can0 up type can bitrate 250000');
    bus.send(null, 0x101, [1]);
    for (let i = 0; i < 12; i++) adapter.command('cansend can0 6A0#01');
    rewire('ok');
    for (const up of ['ip link set can0 up', 'ip link set can0 up type can bitrate 250000']) {
      adapter.command(up);
      expect(details()).toContain('can state ERROR-WARNING (berr-counter tx 96 rx 32)');
    }
  });

  it('changes neither its error counters nor its state on a rejected bitrate', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, text, details } = adapterOn(bus, 'swapped');
    adapter.command('ip link set can0 up type can bitrate 250000');
    adapter.command('cansend can0 6A0#01');
    adapter.command('ip link set can0 up type can bitrate 5');
    expect(text()).toContain('Invalid argument (bitrate 5)');
    expect(details()).toContain('can state ERROR-ACTIVE (berr-counter tx 8 rx 0)');
    for (let i = 0; i < 31; i++) adapter.command('cansend can0 6A0#01');
    adapter.command('ip link set can0 up type can bitrate 5');
    expect(details()).toContain('can state BUS-OFF (berr-counter tx 256 rx 0)');
    adapter.command('ip link set can0 type can bitrate 5');
    expect(details()).toContain('can state BUS-OFF (berr-counter tx 256 rx 0)');
  });

  it('refuses a new bitrate while up, even when told to come up, and changes nothing', () => {
    const bus = new CanBus();
    bus.bitrate = 500_000;
    const { adapter, text, rewire, details } = adapterOn(bus, 'swapped');
    adapter.command('ip link set can0 up type can bitrate 500000');
    bus.send(null, 0x101, [1]);
    for (let i = 0; i < 12; i++) adapter.command('cansend can0 6A0#01');
    rewire('ok');
    adapter.command('candump can0');
    const shown = details();
    expect(shown).toContain('can state ERROR-WARNING (berr-counter tx 96 rx 32)');
    expect(shown).toContain('bitrate 500000');

    const before = text();
    adapter.command('ip link set can0 up type can bitrate 250000');
    expect(text().slice(before.length)).toBe('$ ip link set can0 up type can bitrate 250000\nRTNETLINK answers: Device or resource busy\n');
    expect(details()).toBe(shown);
    bus.send(null, 0x101, [7]); // the running candump still hears the bus
    expect(text()).toContain('  can0  101   [1]  07');
  });

  it('takes a new bitrate with the combined command once taken down', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, text, details } = adapterOn(bus);
    adapter.command('ip link set can0 up type can bitrate 500000');
    bus.send(null, 0x101, [1]);
    expect(details()).toContain('berr-counter tx 0 rx 32');
    adapter.command('ip link set can0 down');
    adapter.command('ip link set can0 up type can bitrate 250000');
    expect(text()).not.toContain('Device or resource busy');
    const shown = details();
    expect(shown).toContain('can state ERROR-ACTIVE (berr-counter tx 0 rx 0)');
    expect(shown).toContain('bitrate 250000');
  });

  it('takes a new bitrate with the combined command after bus-off', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, text, details } = adapterOn(bus);
    adapter.command('ip link set can0 up type can bitrate 500000');
    bus.send(null, 0x101, [1]);
    for (let i = 0; i < 32; i++) adapter.command('cansend can0 6A0#01');
    expect(details()).toContain('can state BUS-OFF (berr-counter tx 256 rx 32)');
    adapter.command('ip link set can0 up type can bitrate 250000');
    expect(text()).not.toContain('Device or resource busy');
    const shown = details();
    expect(shown).toContain('can state ERROR-ACTIVE (berr-counter tx 0 rx 0)');
    expect(shown).toContain('bitrate 250000');
  });

  it('shows STOPPED with clear error counters when never brought up', () => {
    const { adapter, details } = adapterOn(new CanBus());
    expect(details()).toContain('can state STOPPED (berr-counter tx 0 rx 0)');
    adapter.command('ip link set can0 type can bitrate 250000'); // a bitrate alone doesn't start it
    expect(details()).toContain('can state STOPPED (berr-counter tx 0 rx 0)');
  });

  it('shows STOPPED with clear error counters when taken down after bus-off, then restarts', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, details } = adapterOn(bus, 'swapped');
    adapter.command('ip link set can0 up type can bitrate 250000');
    bus.send(null, 0x101, [1]);
    for (let i = 0; i < 32; i++) adapter.command('cansend can0 6A0#01');
    expect(details()).toContain('can state BUS-OFF (berr-counter tx 256 rx 32)');
    adapter.command('ip link set can0 down');
    expect(details()).toContain('can state STOPPED (berr-counter tx 0 rx 0)');
    adapter.command('ip link set can0 up');
    expect(details()).toContain('can state ERROR-ACTIVE (berr-counter tx 0 rx 0)');
    adapter.command('ip link set can0 down');
    expect(details()).toContain('can state STOPPED (berr-counter tx 0 rx 0)');
  });

  it('neither sends nor hears while bus-off, even once the wiring is fixed, until it restarts', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const heard: number[][] = [];
    bus.attach({ receive: (f) => heard.push([f.id, ...f.data]) });
    const { adapter, text, rewire, details } = adapterOn(bus, 'swapped');
    adapter.command('ip link set can0 up type can bitrate 250000');
    adapter.command('candump can0');
    for (let i = 0; i < 32; i++) adapter.command('cansend can0 6A0#01');
    rewire('ok');
    bus.send(null, 0x101, [1]);
    expect(text()).not.toContain('can0  101');
    heard.length = 0;
    adapter.command('cansend can0 6A0#02');
    expect(text()).toContain('write: Network is down (bring can0 up first)');
    expect(heard).toEqual([]);
    adapter.command('candump can0');
    expect(text()).toContain('read: Network is down (bring can0 up first)');
    expect(details()).toContain('can state BUS-OFF (berr-counter tx 256 rx 0)');

    adapter.command('ip link set can0 up');
    expect(details()).toContain('can state ERROR-ACTIVE (berr-counter tx 0 rx 0)');
    adapter.command('cansend can0 6A0#02');
    expect(heard).toEqual([[0x6a0, 2]]);
  });

  it.each([
    ['candump can0 -n5', '-n5'],
    ['candump -x can0', '-x'],
    ['candump -x', '-x'],
    ['candump can0 extra', 'extra'],
    ['candump can0 can0', 'can0'],
    ['candump -n 1 can0,6A0:7FF 2', '2'],
    ['candump can0 -n 1 -n 2', '-n'],
  ])('refuses %s without starting a dump', (line, argument) => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, text } = adapterOn(bus);
    adapter.command('ip link set can0 up type can bitrate 250000');
    const before = text();
    adapter.command(line);
    bus.send(null, 0x6a0, [1]);
    expect(text().slice(before.length)).toBe(`$ ${line}\nError: ${argument} is not available: this Bench adapter can only dump can0, with one filter and -n <count> (try help)\n`);
  });

  it('stops a running dump when it refuses the next candump', () => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, text } = adapterOn(bus);
    adapter.command('ip link set can0 up type can bitrate 250000');
    adapter.command('candump can0');
    adapter.command('candump can0 -n5');
    bus.send(null, 0x101, [1]);
    expect(text()).toContain('^C\nError: -n5 is not available');
    expect(text()).not.toContain('can0  101');
  });

  it.each(['candump -n 1 can0', 'candump can0 -n 1', 'candump -n 1 can0,101:7FF', 'candump can0,101:7FF -n 1'])('dumps one frame with %s', (line) => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, text } = adapterOn(bus);
    adapter.command('ip link set can0 up type can bitrate 250000');
    const before = text();
    adapter.command(line);
    bus.send(null, 0x101, [7]);
    bus.send(null, 0x101, [8]);
    expect(text().slice(before.length)).toBe(`$ ${line}\n  can0  101   [1]  07\n`);
  });

  it.each([
    ['candump', 'Usage: candump can0[,<id>:<mask>] [-n <count>]'],
    ['candump can1', 'Usage: candump can0[,<id>:<mask>] [-n <count>]'],
    ['candump can0 -n', 'candump: -n takes a count from 1 to 1000'],
    ['candump can0,6A0', 'candump: filters look like can0,6A0:7FF'],
  ])('still explains how to complete %s', (line, message) => {
    const { adapter, text } = adapterOn(new CanBus());
    adapter.command('ip link set can0 up type can bitrate 250000');
    const before = text();
    adapter.command(line);
    expect(text().slice(before.length)).toBe(`$ ${line}\n${message}\n`);
  });

  it.each([
    ['cansend can0 6A0#01 6A0#02', '6A0#02'],
    ['cansend can0 6A0#01 -x 6A0#02', '-x'],
  ])('refuses %s without sending or counting an error', (line, argument) => {
    const bus = new CanBus();
    bus.bitrate = 250_000;
    const { adapter, text, rewire, details } = adapterOn(bus, 'swapped');
    adapter.command('ip link set can0 up type can bitrate 250000');
    adapter.command('cansend can0 6A0#01'); // one failed send, so a change either way would show
    // Wired wrong a send would raise the counter; wired right it would lower it.
    for (const wiring of ['swapped', 'ok'] as const) {
      rewire(wiring);
      const before = text();
      adapter.command(line);
      expect(text().slice(before.length)).toBe(`$ ${line}\nError: ${argument} is not available: this Bench adapter can only send one frame at a time (try help)\n`);
      expect(details()).toContain('berr-counter tx 8 rx 0');
    }
    expect(bus.log).toEqual([]);
  });
});
