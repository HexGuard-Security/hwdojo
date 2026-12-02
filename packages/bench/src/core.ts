import { AvrBoard } from './engines/avr.ts';
import { Rp2040Board } from './engines/rp2040.ts';
import { loadBin, loadHex } from './hex.ts';
import type { BoardEngine } from './engines/engine.ts';
import type { BenchCommand, BenchEvent } from './protocol.ts';
import { BOARDS } from './registry.ts';
import { ToolRack } from './tools.ts';

/**
 * The Bench core: everything that runs inside the Worker, without the Worker.
 * The Worker drives it with timers; the headless harness drives it directly.
 */
export class BenchCore {
  private engine: BoardEngine | null = null;
  private tools: ToolRack | null = null;
  private pending: BenchEvent[] = [];
  private paused = false;

  handle(command: BenchCommand): void {
    switch (command.type) {
      case 'boot': {
        const board = BOARDS[command.board];
        if (!board) {
          this.pending.push({ type: 'error', message: `Unknown Board ${command.board}` });
          return;
        }
        const emit = (e: BenchEvent) => this.coalesce(e);
        if (board.engine === 'rp2040js') {
          if (command.firmware.format !== 'bin') {
            this.pending.push({ type: 'error', message: 'An RP2040 Board boots from a flash image (bin)' });
            return;
          }
          // A flash image. A target reset (from the SWD probe) rebuilds the board from it.
          const image = Uint8Array.from(atob(command.firmware.data), (c) => c.charCodeAt(0));
          const build = () => {
            const b = new Rp2040Board(board.id, image, emit);
            return { millis: () => b.millis(), cycles: () => b.cycles(), run: (c: number) => b.run(c), id: b.id, frequency: b.frequency, debugPort: () => b };
          };
          let current = build();
          const rack = new ToolRack(board, current, emit, (halt) => {
            current = build();
            if (halt) current.debugPort().halt();
            this.engine = current;
            rack.retarget(current);
          });
          this.engine = current;
          this.tools = rack;
        } else {
          const program = command.firmware.format === 'bin' ? loadBin(command.firmware.data) : loadHex(command.firmware.data);
          let rack: ToolRack | null = null;
          const engine = new AvrBoard(board.id, program, emit, { usbSerial: board.usbSerial, onTx: (byte, cycle) => rack?.onDeviceTx(byte, cycle) });
          rack = new ToolRack(board, engine, emit);
          this.engine = engine;
          this.tools = rack;
        }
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
      case 'attach':
        this.tools?.attach(command.tool, command.lead, command.pad);
        return;
      case 'set':
        this.tools?.set(command.tool, command.key, command.value);
        return;
      case 'tool-input':
        this.tools?.input(command.tool, command.text);
        return;
      case 'capture':
        this.tools?.capture(command.tool);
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
