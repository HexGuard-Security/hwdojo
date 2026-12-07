import { BasePeripheral, GPIOPinState, I2CMode, RP2040 } from 'rp2040js';
import type { Mcp2515 } from '../can.ts';
import type { I2cBus } from '../i2c.ts';
import type { BoardEngine, EngineListener } from './engine.ts';
import { bootromB1 } from './rp2040-bootrom.ts';

/**
 * An RP2040 board on rp2040js that boots the way a Pico does: the boot ROM reads
 * boot2 from the flash chip over SSI, checks its CRC and runs it, and the
 * firmware then executes from flash (XIP). rp2040js doesn't model the flash
 * chip, the QSPI chip-select or the chip-reset register, so this file adds
 * small models of exactly those.
 *
 * Reset is never rp2040js's own reset() (it erases flash): the Bench rebuilds
 * the whole board from the image instead (ADR 0001, the Bench ticket).
 */

export const RP2040_HZ = 125_000_000;
/** Emulated cycles per run() call at most, so the Worker stays responsive. Tools work in cycles, not wall time. */
const MAX_SLICE_CYCLES = 600_000;
const NANOS_PER_CYCLE = 1e9 / RP2040_HZ;
export const IDCODE = 0x0bc12477; // the RP2040's SW-DP DPIDR
export const LED_PIN = 25;
/** The CAN controller's chip select (SPI0's CSn pin, driven as a GPIO). */
export const CAN_CS_PIN = 17;
/** A door reader's Wiegand lines, driven by the door controller's firmware as plain GPIOs (open-collector style, idle high). */
export const WIEGAND_D0_PIN = 2;
export const WIEGAND_D1_PIN = 3;

export const REGIONS = {
  rom: { start: 0x0000_0000, size: 16 * 1024 },
  flash: { start: 0x1000_0000, size: 2 * 1024 * 1024 },
  sram: { start: 0x2000_0000, size: 264 * 1024 },
} as const;
/** The flash chip's erase unit. */
export const SECTOR = 4096;

/** A blank 2 MB flash chip with `image` programmed from its start: the Bench's flash backing store. */
export function flashWith(image: Uint8Array): Uint8Array {
  const flash = new Uint8Array(REGIONS.flash.size).fill(0xff);
  flash.set(image.subarray(0, REGIONS.flash.size));
  return flash;
}

/**
 * A W25Q16-style SPI NOR flash as the boot ROM sees it: serial and fast read,
 * status, JEDEC and unique ID. Firmware never writes its own flash; the SWD
 * probe programs it (Rp2040Board.programFlash).
 */
export class FlashChip {
  private readonly data: Uint8Array;
  get size(): number {
    return this.data.length;
  }
  private selected = false;
  private cmd = -1;
  private addr = 0;
  private count = 0;
  constructor(data: Uint8Array) {
    this.data = data;
  }
  select(on: boolean): void {
    this.selected = on;
    this.cmd = -1;
    this.count = 0;
    this.addr = 0;
  }
  /** One byte out on MOSI, one byte back on MISO. */
  transfer(out: number): number {
    if (!this.selected) return 0xff;
    if (this.cmd < 0) {
      this.cmd = out;
      return 0xff;
    }
    const i = this.count++;
    switch (this.cmd) {
      case 0x03: // read
      case 0x0b: // fast read (one dummy byte after the address)
        if (i < 3) {
          this.addr = (this.addr << 8) | out;
          return 0xff;
        }
        if (this.cmd === 0x0b && i === 3) return 0xff;
        return this.data[this.addr++ & (this.data.length - 1)] ?? 0xff;
      case 0x05: // status 1
      case 0x35: // status 2
        return 0x00;
      case 0x9f: // JEDEC ID: Winbond W25Q16JV
        return [0xef, 0x40, 0x15][i] ?? 0xff;
      case 0x4b: // unique ID: 4 dummy bytes, then 8 ID bytes
        return i < 4 ? 0xff : [0xe6, 0x60, 0x58, 0x38, 0x83, 0x51, 0x2c, 0x2b][i - 4] ?? 0xff;
      default:
        return 0xff;
    }
  }
}

/** The SSI (flash interface) in plain SPI mode, enough for the boot ROM's flash_put_get. XIP reads bypass it. */
class Ssi extends BasePeripheral {
  private readonly chip: FlashChip;
  private regs = new Map<number, number>();
  private rx: number[] = [];
  constructor(rp2040: RP2040, chip: FlashChip) {
    super(rp2040, 'SSI');
    this.chip = chip;
  }
  override readUint32(offset: number): number {
    if (offset === 0x60) return this.rx.shift() ?? 0; // DR0
    if (offset === 0x28) return 0x6 | (this.rx.length ? 0x8 : 0); // SR: TFNF | TFE | RFNE, never busy
    if (offset === 0x24) return this.rx.length; // RXFLR
    if (offset === 0x20) return 0; // TXFLR
    if (offset === 0x58) return 0x51535049; // IDR
    if (offset === 0x5c) return 0x3430312a; // SSI_COMP_VERSION
    return this.regs.get(offset) ?? 0;
  }
  override writeUint32(offset: number, value: number): void {
    if (offset === 0x60) {
      this.rx.push(this.chip.transfer(value & 0xff));
      if (this.rx.length > 16) this.rx.shift();
      return;
    }
    if (offset === 0x08 && (value & 1) === 0) this.rx = []; // SSIENR off flushes the FIFOs
    this.regs.set(offset, value >>> 0);
  }
}

/** IO_QSPI: the flash chip-select override (OUTOVER: 2 = drive low, 3 = drive high) and its pad (BOOTSEL not pressed). */
class IoQspi extends BasePeripheral {
  private readonly chip: FlashChip;
  private regs = new Map<number, number>();
  constructor(rp2040: RP2040, chip: FlashChip) {
    super(rp2040, 'IO_QSPI');
    this.chip = chip;
  }
  override readUint32(offset: number): number {
    // SS status: the pad reads high (INFROMPAD), so BOOTSEL isn't held and the ROM boots from flash.
    if (offset === 0x08) return 1 << 17;
    return this.regs.get(offset) ?? 0;
  }
  override writeUint32(offset: number, value: number): void {
    this.regs.set(offset, value >>> 0);
    if (offset === 0x0c) {
      const outover = (value >>> 8) & 3;
      if (outover === 2) this.chip.select(true);
      else this.chip.select(false);
    }
  }
}

/** VREG_AND_CHIP_RESET: a plain power-on reset (no rescue-debug or watchdog restart flags). */
class ChipReset extends BasePeripheral {
  override readUint32(offset: number): number {
    return offset === 0x00 ? 0xb1 : 0; // VREG enabled at 1.10 V; CHIP_RESET reports power-on
  }
  override writeUint32(): void {}
}

/** What the SWD probe can do through the debug port. Halted means the core executes nothing. */
export interface DebugPort {
  readonly idcode: number;
  readonly halted: boolean;
  halt(): void;
  resume(): void;
  registers(): { name: string; value: number }[];
  /** Bytes from ROM, flash or SRAM, as the MEM-AP reads them; null if any byte is outside those. */
  read(address: number, length: number): Uint8Array | null;
  /** A 32-bit word over the bus (any mapped address), or null if the access faults. */
  readWord(address: number): number | null;
  /**
   * Writes a 32-bit word over the bus. Flash is execute-in-place, so a bus write
   * to it (or to ROM) changes nothing: 'read-only'. 'fault' for unmapped addresses.
   */
  writeWord(address: number, value: number): 'ok' | 'read-only' | 'fault';
  /**
   * Programs flash at a byte offset, the way the probe's flash algorithm does:
   * `erase` first erases every 4 KB sector the data touches (all of it, so the
   * rest of a partly covered sector reads 0xff); programming only clears bits.
   * Returns whether the flash now reads back as `data`.
   */
  programFlash(offset: number, data: Uint8Array, erase: boolean): { verified: boolean; sectors: [number, number] };
}

export class Rp2040Board implements BoardEngine, DebugPort {
  readonly id: string;
  readonly frequency = RP2040_HZ;
  readonly idcode = IDCODE;
  private readonly mcu: RP2040;
  private isHalted = false;
  private led = false;

  private readonly store: Uint8Array;

  /**
   * `flash` is the backing store (a full 2 MB chip, see flashWith), or a shorter
   * image to program into a blank chip. A full-size store is shared, not copied:
   * the probe's writes land in it, so they outlive a target reset, as on a real
   * chip.
   */
  constructor(id: string, flash: Uint8Array, emit: EngineListener, opts: { onTx?(byte: number, cycle: number): void; i2c?: I2cBus; can?: Mcp2515; onWiegand?(line: 0 | 1, level: 0 | 1, cycle: number): void } = {}) {
    this.id = id;
    const mcu = new RP2040();
    mcu.logger = { debug() {}, info() {}, warn() {}, error() {} } as unknown as RP2040['logger'];
    this.store = flash.length === REGIONS.flash.size ? flash : flashWith(flash);
    const chip = new FlashChip(mcu.flash);
    const peripherals = mcu.peripherals as Record<number, BasePeripheral>;
    peripherals[0x18000] = new Ssi(mcu, chip);
    peripherals[0x40018] = new IoQspi(mcu, chip);
    peripherals[0x40064] = new ChipReset(mcu, 'VREG_AND_CHIP_RESET');
    // BOOTSEL released: the flash chip-select line idles high (pulled up), so the ROM boots from flash.
    const ss = mcu.qspi[1] as unknown as { padValue: number; setInputValue(v: boolean): void } | undefined;
    if (ss) ss.padValue = 0x5a; // PADS_QSPI SS reset value: input enabled, pull-up on
    ss?.setInputValue(true);
    mcu.loadBootrom(bootromB1()); // (this erases rp2040js's flash array, so load it afterwards)
    // The chip (for the ROM's SSI reads) and XIP (rp2040js's flash array) read the same bytes.
    mcu.flash.set(this.store);
    mcu.core.reset();
    // UART0 (GP0 TX, GP1 RX): each byte the firmware sends goes to the Tools with the cycle it left at.
    const uart = mcu.uart[0];
    if (uart && opts.onTx) uart.onByte = (byte: number) => opts.onTx?.(byte, mcu.core.cycles);
    // I2C0: the board's bus (an EEPROM on the keypad), answered at once, transaction by transaction.
    const i2c = mcu.i2c[0];
    const bus = opts.i2c;
    if (i2c && bus) {
      i2c.onStart = (repeated) => {
        bus.start(repeated);
        i2c.completeStart();
      };
      i2c.onConnect = (address, mode) => i2c.completeConnect(bus.connect(address, mode === I2CMode.Read));
      i2c.onWriteByte = (value) => i2c.completeWrite(bus.write(value));
      i2c.onReadByte = (ack) => i2c.completeRead(bus.read(ack));
      i2c.onStop = () => {
        bus.stop();
        i2c.completeStop();
      };
    }
    // SPI0 (GP16 MISO, GP18 SCK, GP19 MOSI) to the CAN controller, chip select on GP17 (driven as a
    // plain GPIO, active low). Each byte is answered at once.
    const spi = mcu.spi[0];
    const can = opts.can;
    if (spi && can) {
      spi.onTransmit = (value: number) => spi.completeTransmit(can.transfer(value));
      const cs = mcu.gpio[CAN_CS_PIN];
      let selected = false;
      cs?.addListener(() => {
        const low = cs.value === GPIOPinState.Low;
        if (low !== selected) {
          selected = low;
          can.select(low);
        }
      });
    }
    // Wiegand D0 (GP2) and D1 (GP3): every level change goes to the Tools with its cycle.
    const onWiegand = opts.onWiegand;
    if (onWiegand) {
      for (const [line, pin] of [[0, WIEGAND_D0_PIN], [1, WIEGAND_D1_PIN]] as const) {
        const gpio = mcu.gpio[pin];
        let level: 0 | 1 = 1;
        gpio?.addListener(() => {
          const now: 0 | 1 = gpio.value === GPIOPinState.Low ? 0 : 1;
          if (now !== level) {
            level = now;
            onWiegand(line, now, mcu.core.cycles);
          }
        });
      }
    }
    mcu.gpio[LED_PIN]?.addListener(() => {
      const on = mcu.gpio[LED_PIN]?.value === GPIOPinState.High;
      if (on !== this.led) {
        this.led = on;
        emit({ type: 'led', id: 'STATUS', on, at: this.millis() });
      }
    });
    this.mcu = mcu;
  }

  millis(): number {
    return (this.mcu.core.cycles / RP2040_HZ) * 1000;
  }

  cycles(): number {
    return this.mcu.core.cycles;
  }

  run(cycles: number): void {
    if (this.isHalted) return;
    const { core, clock } = this.mcu;
    const end = core.cycles + Math.min(cycles, MAX_SLICE_CYCLES);
    while (core.cycles < end && !this.isHalted) {
      if (core.waiting) {
        const next = (clock as unknown as { nanosToNextAlarm: number }).nanosToNextAlarm;
        if (!Number.isFinite(next)) break; // sleeping with nothing scheduled: idle until poked
        // At least one cycle, so an alarm that's due now still moves time on.
        const step = Math.max(next, NANOS_PER_CYCLE);
        (clock as unknown as { tick(n: number): void }).tick(step);
        core.cycles += Math.ceil(step / NANOS_PER_CYCLE);
        continue;
      }
      const used = core.executeInstruction();
      (clock as unknown as { tick(n: number): void }).tick(used * NANOS_PER_CYCLE);
    }
  }

  /** UART0's baud as the firmware programmed it (from clk_peri and its divisors), or 0 before it's set up. */
  uartBaud(): number {
    const uart = this.mcu.uart[0];
    return uart?.baudDivider ? uart.baudRate : 0;
  }

  /** Bytes arriving on UART0's RX pin. */
  writeRx(bytes: number[]): void {
    for (const b of bytes) this.mcu.uart[0]?.feedByte(b);
  }

  get halted(): boolean {
    return this.isHalted;
  }

  halt(): void {
    this.isHalted = true;
  }

  resume(): void {
    this.isHalted = false;
  }

  registers(): { name: string; value: number }[] {
    const r = this.mcu.core.registers;
    return [
      ...Array.from({ length: 13 }, (_, i) => ({ name: `r${i}`, value: (r[i] ?? 0) >>> 0 })),
      { name: 'sp', value: (r[13] ?? 0) >>> 0 },
      { name: 'lr', value: (r[14] ?? 0) >>> 0 },
      { name: 'pc', value: this.mcu.core.PC >>> 0 },
      { name: 'xPSR', value: this.mcu.core.xPSR >>> 0 },
    ];
  }

  read(address: number, length: number): Uint8Array | null {
    for (const [, region] of Object.entries(REGIONS)) {
      if (address >= region.start && address + length <= region.start + region.size) {
        const offset = address - region.start;
        const source =
          region === REGIONS.rom
            ? new Uint8Array(this.mcu.bootrom.buffer)
            : region === REGIONS.flash
              ? this.mcu.flash
              : this.mcu.sram;
        return source.slice(offset, offset + length);
      }
    }
    return null;
  }

  readWord(address: number): number | null {
    if (address % 4 !== 0) return null;
    const direct = this.read(address, 4);
    if (direct) return new DataView(direct.buffer).getUint32(0, true);
    const peripheral = this.mcu.findPeripheral(address);
    if (!peripheral || peripheral.constructor.name === 'UnimplementedPeripheral') return null;
    return this.mcu.readUint32(address) >>> 0;
  }

  writeWord(address: number, value: number): 'ok' | 'read-only' | 'fault' {
    if (address % 4 !== 0) return 'fault';
    const inRegion = (r: { start: number; size: number }) => address >= r.start && address < r.start + r.size;
    if (inRegion(REGIONS.rom) || inRegion(REGIONS.flash)) return 'read-only';
    if (inRegion(REGIONS.sram)) {
      new DataView(this.mcu.sram.buffer, this.mcu.sram.byteOffset).setUint32(address - REGIONS.sram.start, value >>> 0, true);
      return 'ok';
    }
    const peripheral = this.mcu.findPeripheral(address);
    if (!peripheral || peripheral.constructor.name === 'UnimplementedPeripheral') return 'fault';
    this.mcu.writeUint32(address, value >>> 0);
    return 'ok';
  }

  programFlash(offset: number, data: Uint8Array, erase: boolean): { verified: boolean; sectors: [number, number] } {
    const first = Math.floor(offset / SECTOR);
    const last = Math.floor((offset + data.length - 1) / SECTOR);
    for (const target of [this.store, this.mcu.flash]) {
      if (erase) target.fill(0xff, first * SECTOR, (last + 1) * SECTOR);
      for (let i = 0; i < data.length; i++) target[offset + i] = (target[offset + i] ?? 0xff) & (data[i] ?? 0xff);
    }
    let verified = true;
    for (let i = 0; i < data.length && verified; i++) verified = this.mcu.flash[offset + i] === data[i];
    return { verified, sectors: [first, last] };
  }
}
