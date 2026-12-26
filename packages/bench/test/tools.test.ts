import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BenchCore } from '../src/core.ts';
import type { BenchEvent } from '../src/protocol.ts';
import { receive } from '../src/uart.ts';

const firmware = readFileSync(resolve(import.meta.dirname, '../../../content/labs/uart-console/firmware/uart_console.hex'), 'utf8');

/** A headless hwdojo-cam Bench, driven through the Worker protocol. */
function cam() {
  const core = new BenchCore();
  core.handle({ type: 'boot', board: 'hwdojo-cam', firmware: { format: 'hex', data: firmware } });
  const events: BenchEvent[] = [];
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 16) {
      core.advance(16);
      events.push(...core.drain());
    }
  };
  const send = (c: Parameters<BenchCore['handle']>[0]) => {
    core.handle(c);
    events.push(...core.drain());
  };
  const text = (port: string) => events.flatMap((e) => (e.type === 'serial' && e.port === port ? [e.text] : [])).join('');
  return { run, send, events, text };
}

const wireAdapter = (b: ReturnType<typeof cam>, baud: number) => {
  b.send({ type: 'attach', tool: 'uart-adapter', lead: 'GND', pad: 'P3' });
  b.send({ type: 'attach', tool: 'uart-adapter', lead: 'RX', pad: 'P2' });
  b.send({ type: 'attach', tool: 'uart-adapter', lead: 'TX', pad: 'P1' });
  b.send({ type: 'set', tool: 'uart-adapter', key: 'baud', value: baud });
};

describe('UART line model', () => {
  it('a receiver at the right baud gets the byte; a wrong baud gets something else', () => {
    expect(receive(0x41, 115_200, 115_200, 16e6)).toBe(0x41);
    expect(receive(0x41, 117_647, 115_200, 16e6)).toBe(0x41); // the device's real U2X baud is ~2% off
    expect(receive(0x41, 115_200, 9_600, 16e6)).not.toBe(0x41);
  });
});

describe('hwdojo-cam with Tools', () => {
  it('the UART adapter decodes the boot log at 115200 with RX on TX and a shared ground', () => {
    const b = cam();
    wireAdapter(b, 115_200);
    b.run(300);
    expect(b.text('uart-adapter')).toContain('[ hwdojo-cam  IP camera   fw 1.2.3 ]');
    expect(b.text('uart-adapter')).toContain('login: ');
  });

  it('disconnecting RX silences the adapter until reattached, preserving baud and the other leads', () => {
    const b = cam();
    wireAdapter(b, 115_200);
    b.send({ type: 'attach', tool: 'uart-adapter', lead: 'RX', pad: null });
    expect(b.events).toContainEqual(expect.objectContaining({ type: 'wired', tool: 'uart-adapter', lead: 'RX', pad: null }));
    b.run(300);
    expect(b.text('uart-adapter')).toBe('');
    b.send({ type: 'attach', tool: 'uart-adapter', lead: 'RX', pad: 'P2' });
    b.send({ type: 'tool-input', tool: 'uart-adapter', text: 'root\r' });
    b.run(100);
    expect(b.text('uart-adapter')).toContain('Password: ');
  });

  it('a wrong baud gives garbage, not the boot log', () => {
    const b = cam();
    wireAdapter(b, 9_600);
    b.run(300);
    expect(b.text('uart-adapter').length).toBeGreaterThan(10);
    expect(b.text('uart-adapter')).not.toContain('hwdojo-cam');
  });

  it('without a shared ground, or on the wrong pad, the adapter hears nothing', () => {
    const noGround = cam();
    noGround.send({ type: 'attach', tool: 'uart-adapter', lead: 'RX', pad: 'P2' });
    noGround.send({ type: 'set', tool: 'uart-adapter', key: 'baud', value: 115_200 });
    noGround.run(300);
    expect(noGround.text('uart-adapter')).toBe('');
    const wrongPad = cam();
    wrongPad.send({ type: 'attach', tool: 'uart-adapter', lead: 'GND', pad: 'P3' });
    wrongPad.send({ type: 'attach', tool: 'uart-adapter', lead: 'RX', pad: 'P4' });
    wrongPad.run(300);
    expect(wrongPad.text('uart-adapter')).toBe('');
  });

  it('typing through the adapter logs in and the hidden command prints the (unpatched) Flag placeholder', () => {
    const b = cam();
    wireAdapter(b, 115_200);
    b.run(300);
    for (const line of ['root\r', 'root\r', 'help\r', 'sys_unlock\r']) {
      b.send({ type: 'tool-input', tool: 'uart-adapter', text: line });
      b.run(100);
    }
    const out = b.text('uart-adapter');
    expect(out).toContain('Welcome to hwdojo-cam');
    expect(out).toContain('commands: help, status, reboot');
    expect(out).toContain('maintenance unlock: @@HWDOJO_FLAG_PLACEHOLDER_@@@');
  });

  it('the multimeter reads 3.3 V against ground, and nothing without a ground reference', () => {
    const b = cam();
    b.send({ type: 'attach', tool: 'multimeter', lead: 'COM', pad: 'P3' });
    b.send({ type: 'attach', tool: 'multimeter', lead: 'V', pad: 'P4' });
    b.send({ type: 'attach', tool: 'multimeter', lead: 'V', pad: 'P3' });
    b.send({ type: 'attach', tool: 'multimeter', lead: 'COM', pad: 'P1' });
    b.send({ type: 'attach', tool: 'multimeter', lead: 'V', pad: 'P2' });
    const readings = b.events.flatMap((e) => (e.type === 'meter' ? [e.volts] : []));
    expect(readings).toEqual([3.3, 0, -3.3, null]); // COM on 3.3 V, V on ground reads negative, as a real meter would
  });

  it('the logic analyzer on TX measures the boot burst and infers 115200 baud', () => {
    const b = cam();
    b.send({ type: 'attach', tool: 'logic-analyzer', lead: 'GND', pad: 'P3' });
    b.send({ type: 'attach', tool: 'logic-analyzer', lead: 'CH0', pad: 'P2' });
    b.run(300);
    b.send({ type: 'capture', tool: 'logic-analyzer' });
    const capture = b.events.find((e) => e.type === 'capture');
    expect(capture?.type === 'capture' && capture.measurements).toMatchObject({ inferredBaud: 115_200 });
    expect(capture?.type === 'capture' && capture.measurements?.decoded).toContain('login: ');
    expect(capture?.type === 'capture' && capture.edges.length).toBeGreaterThan(100);
  });

  it('the logic analyzer on a power pad shows a flat line', () => {
    const b = cam();
    b.send({ type: 'attach', tool: 'logic-analyzer', lead: 'GND', pad: 'P3' });
    b.send({ type: 'attach', tool: 'logic-analyzer', lead: 'CH0', pad: 'P4' });
    b.run(300);
    b.send({ type: 'capture', tool: 'logic-analyzer' });
    const capture = b.events.find((e) => e.type === 'capture');
    expect(capture?.type === 'capture' && [capture.edges.length, capture.idle]).toEqual([0, 1]);
  });
});
