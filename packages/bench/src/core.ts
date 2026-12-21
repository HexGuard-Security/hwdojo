import { AvrBoard } from './engines/avr.ts';
import { FlashChip, Rp2040Board, flashWith } from './engines/rp2040.ts';
import { CanBus, Gateway, Mcp2515 } from './can.ts';
import { Eeprom24c02, I2cBus } from './i2c.ts';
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
  /** The CAN board's gateway node, polled as Board time passes. */
  private gateway: Gateway | null = null;
  private pending: BenchEvent[] = [];
  private paused = false;
  /** The Bench's files by name: Tool dumps and files the Learner added. A Bench reset clears them (a new core). */
  private files = new Map<string, Uint8Array>();
  /** Most bytes one added file may have (a whole flash chip). */
  static readonly MAX_FILE = 2 * 1024 * 1024;

  handle(command: BenchCommand): void {
    switch (command.type) {
      case 'boot': {
        const board = BOARDS[command.board];
        if (!board) {
          this.pending.push({ type: 'error', message: `Unknown Board ${command.board}` });
          return;
        }
        this.files.clear();
        this.gateway = null;
        const emit = (e: BenchEvent) => {
          if (e.type === 'artifact') this.files.set(e.name, e.data);
          this.coalesce(e);
        };
        if (board.engine === 'rp2040js') {
          if (command.firmware.format !== 'bin') {
            this.pending.push({ type: 'error', message: 'An RP2040 Board boots from a flash image (bin)' });
            return;
          }
          // The flash chip's contents: the image, then whatever the SWD probe programs. A target
          // reset rebuilds the board around the same chip; a Bench reset boots a new core from the image.
          const flash = flashWith(Uint8Array.from(atob(command.firmware.data), (c) => c.charCodeAt(0)));
          // The same chip, as an SPI flash programmer on a test clip reaches it.
          const clipped = new FlashChip(flash);
          // A board with an I2C bus has a settings EEPROM: it starts blank and, like the flash, keeps
          // its bytes across target resets (the firmware writes its factory defaults on first boot).
          const eeprom = board.pads.some((p) => p.signal === 'i2c-sda') ? new Eeprom24c02(new Uint8Array(256).fill(0xff)) : null;
          const bus = eeprom ? new I2cBus([eeprom]) : null;
          // A board with CAN pads has a CAN controller on SPI0, a bus, and a gateway node polling it.
          const canBus = board.pads.some((p) => p.signal === 'can-h') ? new CanBus() : null;
          const controller = canBus ? new Mcp2515(canBus) : null;
          this.gateway = canBus ? new Gateway(canBus) : null;
          const wiegand = board.pads.some((p) => p.signal === 'wiegand-d0');
          let rack: ToolRack | null = null;
          const build = () => {
            const b = new Rp2040Board(board.id, flash, emit, {
              onTx: (byte, cycle) => rack?.onDeviceTx(byte, cycle),
              ...(bus ? { i2c: bus } : {}),
              ...(controller ? { can: controller } : {}),
              ...(wiegand ? { onWiegand: (line: 0 | 1, level: 0 | 1, cycle: number) => rack?.onWiegand(line, level, cycle) } : {}),
            });
            return {
              id: b.id,
              frequency: b.frequency,
              millis: () => b.millis(),
              cycles: () => b.cycles(),
              run: (c: number) => b.run(c),
              uartBaud: () => b.uartBaud(),
              writeRx: (bytes: number[]) => b.writeRx(bytes),
              debugPort: () => b,
              spiFlash: () => clipped,
              i2cBus: () => bus,
              canBus: () => canBus,
            };
          };
          let current = build();
          // The bus stamps its transactions with the board's time, for the logic analyzer.
          if (bus) bus.time = () => (current.cycles() / current.frequency) * 1e6;
          if (canBus) canBus.time = () => current.millis();
          rack = new ToolRack(
            board,
            current,
            emit,
            (halt) => {
              current = build();
              if (halt) current.debugPort().halt();
              this.engine = current;
              rack?.retarget(current);
            },
            (name) => this.files.get(name) ?? null,
          );
          this.engine = current;
          this.tools = rack;
        } else {
          const program = command.firmware.format === 'bin' ? loadBin(command.firmware.data) : loadHex(command.firmware.data);
          let rack: ToolRack | null = null;
          const engine = new AvrBoard(board.id, program, emit, {
            usbSerial: board.usbSerial,
            onTx: (byte, cycle) => rack?.onDeviceTx(byte, cycle),
            onLed: (on, cycle) => rack?.onLed(on, cycle),
          });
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
      case 'add-file': {
        if (!this.engine || !/^[\w.-]{1,64}$/.test(command.name) || command.data.length > BenchCore.MAX_FILE) return;
        if (command.source === 'swd-probe' || command.source === 'spi-programmer') return; // only the Tools themselves make dumps
        const data = new Uint8Array(command.data);
        this.files.set(command.name, data);
        this.pending.push({ type: 'artifact', tool: command.source, name: command.name, address: command.address >>> 0, data, at: this.engine.millis() });
        return;
      }
    }
  }

  /** Runs the Board for `ms` of emulated time. */
  advance(ms: number): void {
    if (!this.engine || this.paused) return;
    this.engine.run(Math.round((ms / 1000) * this.engine.frequency));
    this.gateway?.tick(this.engine.millis());
    this.tools?.advance(ms);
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
