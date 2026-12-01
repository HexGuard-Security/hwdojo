import { ArduinoUno } from './engines/arduino-uno.ts';
import { loadBin, loadHex } from './hex.ts';
import type { BoardEngine } from './engines/engine.ts';
import type { BenchCommand, BenchEvent } from './protocol.ts';
import { BOARDS } from './registry.ts';

/**
 * The Bench core: everything that runs inside the Worker, without the Worker.
 * The Worker drives it with timers; the headless harness drives it directly.
 */
export class BenchCore {
  private engine: BoardEngine | null = null;
  private pending: BenchEvent[] = [];
  private paused = false;

  handle(command: BenchCommand): void {
    switch (command.type) {
      case 'boot': {
        if (!BOARDS[command.board]) {
          this.pending.push({ type: 'error', message: `Unknown Board ${command.board}` });
          return;
        }
        const emit = (e: BenchEvent) => this.coalesce(e);
        const program = command.firmware.format === 'bin' ? loadBin(command.firmware.data) : loadHex(command.firmware.data);
        this.engine = new ArduinoUno(program, emit);
        this.pending.push({ type: 'booted', board: command.board, at: 0 });
        return;
      }
      case 'pause':
        this.paused = true;
        return;
      case 'resume':
        this.paused = false;
        return;
      case 'serial-write':
        return;
    }
  }

  /** Runs the Board for `ms` of emulated time. */
  advance(ms: number): void {
    if (!this.engine || this.paused) return;
    this.engine.run(Math.round((ms / 1000) * this.engine.frequency));
  }

  /** Takes the events produced since the last call. */
  drain(): BenchEvent[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }

  /** Serial bytes arrive one at a time; join consecutive ones on the same port into one event. */
  private coalesce(event: BenchEvent): void {
    const last = this.pending.at(-1);
    if (event.type === 'serial' && last?.type === 'serial' && last.port === event.port) {
      last.text += event.text;
      return;
    }
    this.pending.push(event);
  }
}
