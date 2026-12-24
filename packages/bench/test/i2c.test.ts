import { describe, expect, it } from 'vitest';
import { Eeprom24c02, I2cAdapter, I2cBus } from '../src/i2c.ts';
import type { BenchEvent } from '../src/protocol.ts';

/** An adapter on a bus with one EEPROM, which writes down every call that reaches the chip. */
function adapter({ wired = true } = {}) {
  const events: BenchEvent[] = [];
  const traffic: string[] = [];
  const contents = Uint8Array.from({ length: 256 }, (_, i) => i ^ 0xa5);
  class RecordedEeprom extends Eeprom24c02 {
    override connect(read: boolean) {
      traffic.push(read ? 'R' : 'W');
      return super.connect(read);
    }
    override write(byte: number) {
      traffic.push(`write ${byte}`);
      return super.write(byte);
    }
    override read() {
      traffic.push('read');
      return super.read();
    }
  }
  const data = contents.slice();
  const bus = new I2cBus([new RecordedEeprom(data)]);
  const tool = new I2cAdapter({ tool: 'i2c-adapter', bus: () => bus, devices: () => bus.devices, wiredOk: () => wired, emit: (e) => events.push(e), millis: () => 50 });
  /** What one command prints, its echo included. */
  const run = (line: string) => {
    const from = events.length;
    tool.command(line);
    return events.slice(from).flatMap((e) => e.type === 'serial' ? [e.text] : []).join('');
  };
  const writes = () => events.filter((e) => e.type === 'write');
  return { bus, tool, run, writes, traffic, data, contents };
}

describe('I2C adapter commands', () => {
  it.each([
    ['i2cset -y 1 0x50 0x00 0x12 0x34 i', '0x34'],
    ['i2cset -y 1 0x50 0x00 0x12 0x34 b', '0x34'],
    ['i2cset -y 1 0x50 0x00 0x12 w', 'w'],
    ['i2cset -y 1 0x50 0x00 0x12 b i', 'i'],
    ['i2cset -y -m 0x0f 1 0x50 0x00 0x12', '-m'],
    ['i2cset -y 1 0x50 0x00 0x12 -r', '-r'],
    ['i2cget -y 1 0x50 0x00 w', 'w'],
    ['i2cget -f -y 1 0x50 0x00', '-f'],
    ['i2cdump -y 1 0x50 w', 'w'],
    ['i2cdump -y -r 0x00-0x0f 1 0x50 b', '-r'],
    ['i2cdetect -y 1 0x50 0x57', '0x50'],
    ['i2cdetect -y 1 b', 'b'],
    ['i2cdetect -y -r 1', '-r'],
    ['i2cdetect -l', '-l'],
  ])('refuses %s without touching the bus', (line, argument) => {
    const { run, writes, traffic, data, contents } = adapter();
    expect(run(line)).toBe(`$ ${line}\nError: ${argument} is not available: this Bench adapter can only scan the whole bus and read or write one byte at a time (try help)\n`);
    expect(traffic).toEqual([]);
    expect(data).toEqual(contents);
    expect(writes()).toEqual([]);
  });

  it.each(['i2cdetect -y 1', 'i2cdetect 1'])('scans the bus with %s', (line) => {
    expect(adapter().run(line)).toMatch(/^50: 50 --/m);
  });

  it.each(['i2cdump -y 1 0x50', 'i2cdump -y 1 0x50 b'])('dumps all 256 bytes with %s', (line) => {
    const { run, contents } = adapter();
    const rows = run(line).split('\n').filter((l) => /^[0-9a-f]0: /.test(l));
    const bytes = rows.flatMap((l) => l.slice(4, 51).split(' ').map((b) => Number.parseInt(b, 16)));
    expect(bytes).toEqual([...contents]);
  });

  it.each(['i2cget -y 1 0x50 0x01', 'i2cget -y 1 0x50 0x01 b', 'i2cget 1 0x50 1 b -y'])('reads one byte with %s', (line) => {
    expect(adapter().run(line)).toBe(`$ ${line}\n0xa4\n`);
  });

  it.each(['i2cset -y 1 0x50 0x10 0x12', 'i2cset -y 1 0x50 0x10 0x12 b'])('writes one byte with %s', (line) => {
    const { run, writes, data, contents } = adapter();
    run(line);
    expect(data).toEqual(contents.with(0x10, 0x12));
    expect(writes()).toEqual([{ type: 'write', tool: 'i2c-adapter', kind: 'memory', address: 0x10, size: 1, file: null, verified: true, at: 50 }]);
  });

  it.each([
    ['i2cdetect -y', 'Error: give the bus number: i2cdetect -y 1 …'],
    ['i2cdump -y 0x50 b', 'Error: give the bus number: i2cdump -y 1 …'],
    ['i2cdump -y 1', 'Error: give a device address such as 0x50'],
    ['i2cget -y 1 0x50', 'usage: i2cget -y 1 <address> <register>'],
    ['i2cset -y 1 0x50', 'usage: i2cset -y 1 <address> <register> <value>'],
    ['i2cset -y 1 0x50 0x00', 'usage: i2cset -y 1 <address> <register> <value> (a byte, such as 0x02)'],
    ['i2cset -y 1 0x50 0x00 b', 'usage: i2cset -y 1 <address> <register> <value> (a byte, such as 0x02)'],
  ])('still says what is missing in %s', (line, message) => {
    const { run, traffic } = adapter();
    expect(run(line)).toBe(`$ ${line}\n${message}\n`);
    expect(traffic).toEqual([]);
  });

  it('still points to the wiring when nothing answers', () => {
    const { run, traffic } = adapter({ wired: false });
    expect(run('i2cget -y 1 0x50 0x00')).toContain('Error: no device answers at 0x50 (check the wiring, then i2cdetect -y 1)');
    expect(traffic).toEqual([]);
  });

  it('still lists its commands and rejects unknown ones', () => {
    const { run } = adapter();
    expect(run('help')).toContain('i2cset -y 1 <address> <register> <value>');
    expect(run('i2ctransfer -y 1')).toContain('i2ctransfer: command not found (try help)');
  });
});

describe('I2C adapter sniff', () => {
  const LEGEND = 'S start, Sr repeated start, P stop; addresses are 7-bit; ACK/NACK after each byte';
  const partial = (total: number) => `Showing the latest 8 of ${total} transactions since the adapter was wired`;
  const line = (register: number) => `S 0x50 W ACK 0x${register.toString(16).padStart(2, '0')} ACK P`;
  /** The transaction lines for registers first to last. */
  const lines = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => line(first + i));
  const printed = (...rows: string[]) => `$ sniff\n${rows.join('\n')}\n`;

  function sniffer() {
    const { bus, tool, run } = adapter();
    /** The board's processor addresses registers first to last, one finished transaction each. */
    const talk = (first: number, last: number) => {
      for (let register = first; register <= last; register++) {
        bus.start(false);
        bus.connect(0x50, false);
        bus.write(register);
        bus.stop();
      }
    };
    return { bus, talk, rewire: () => tool.wiringChanged(), sniff: () => run('sniff') };
  }

  it.each([1, 7, 8])('shows all of %i transactions without a count', (total) => {
    const { talk, sniff } = sniffer();
    talk(1, total);
    expect(sniff()).toBe(printed(LEGEND, ...lines(1, total)));
  });

  it.each([9, 23, 64])('says it shows the latest 8 of %i transactions', (total) => {
    const { talk, sniff } = sniffer();
    talk(1, total);
    expect(sniff()).toBe(printed(LEGEND, partial(total), ...lines(total - 7, total)));
  });

  it.each([65, 200])('counts all %i transactions after the bus log has overflowed', (total) => {
    const { bus, talk, sniff } = sniffer();
    talk(1, total);
    expect(bus.log).toHaveLength(64);
    expect(sniff()).toBe(printed(LEGEND, partial(total), ...lines(total - 7, total)));
  });

  it('starts the count again after rewiring', () => {
    const { talk, rewire, sniff } = sniffer();
    talk(1, 70);
    expect(sniff()).toContain(partial(70));
    rewire();
    expect(sniff()).toContain('No traffic yet');
    talk(71, 78);
    expect(sniff()).toBe(printed(LEGEND, ...lines(71, 78)));
    talk(79, 80);
    expect(sniff()).toBe(printed(LEGEND, partial(10), ...lines(73, 80)));
    talk(81, 150);
    expect(sniff()).toBe(printed(LEGEND, partial(80), ...lines(143, 150)));
  });

  it('says in help that sniff shows the latest traffic', () => {
    expect(adapter().run('help')).toMatch(/^ {2}sniff +show the latest bus traffic since the adapter was wired$/m);
  });
});
