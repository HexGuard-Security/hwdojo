import {
  AVRIOPort,
  AVRTimer,
  AVRUSART,
  CPU,
  PinState,
  avrInstruction,
  portBConfig,
  portDConfig,
  timer0Config,
  timer1Config,
  timer2Config,
  usart0Config,
} from 'avr8js';
import type { BoardEngine, EngineListener } from './engine.ts';

const FREQ_HZ = 16_000_000;
const LED_BIT = 5; // PB5, Arduino pin 13, the on-board "L" LED
const UCSR0A = 0xc0;
const RXC0 = 0x80;

export interface AvrOptions {
  /** The UART goes to the Board's own USB serial port (an Uno) and is shown directly. */
  usbSerial: boolean;
  /** Each transmitted byte is also visible on the board's TX pin. */
  onTx?: (byte: number, cycle: number) => void;
  onLed?: (on: boolean, cycle: number) => void;
}

/** An ATmega328P board @ 16 MHz on avr8js. */
export class AvrBoard implements BoardEngine {
  readonly id: string;
  readonly frequency = FREQ_HZ;
  private cpu: CPU;
  private usart: AVRUSART;
  private led = false;
  private rxQueue: number[] = [];

  constructor(id: string, program: Uint16Array, emit: EngineListener, options: AvrOptions) {
    this.id = id;
    this.cpu = new CPU(program);
    const portB = new AVRIOPort(this.cpu, portBConfig);
    // Port D and the timers wire themselves into the CPU: firmware delays and other pins need them.
    new AVRIOPort(this.cpu, portDConfig);
    new AVRTimer(this.cpu, timer0Config);
    new AVRTimer(this.cpu, timer1Config);
    new AVRTimer(this.cpu, timer2Config);
    this.usart = new AVRUSART(this.cpu, usart0Config, FREQ_HZ);

    portB.addListener(() => {
      const on = portB.pinState(LED_BIT) === PinState.High;
      if (on !== this.led) {
        this.led = on;
        emit({ type: 'led', id: 'L', on, at: this.millis() });
        options.onLed?.(on, this.cpu.cycles);
      }
    });
    this.usart.onByteTransmit = (byte) => {
      if (options.usbSerial) emit({ type: 'serial', port: 'usb', text: String.fromCharCode(byte), at: this.millis() });
      options.onTx?.(byte, this.cpu.cycles);
    };
  }

  millis(): number {
    return (this.cpu.cycles / FREQ_HZ) * 1000;
  }

  cycles(): number {
    return this.cpu.cycles;
  }

  /** The UART's real configured baud (from UBRR and U2X), not always a standard rate. */
  uartBaud(): number {
    return this.usart.baudRate;
  }

  /** Bytes arriving on the UART's RX line, delivered as fast as the firmware reads them. */
  writeRx(bytes: number[]): void {
    this.rxQueue.push(...bytes.map((b) => b & 0xff));
  }

  run(cycles: number): void {
    const end = this.cpu.cycles + cycles;
    while (this.cpu.cycles < end) {
      avrInstruction(this.cpu);
      this.cpu.tick();
      if (this.rxQueue.length && this.usart.rxEnable && !this.usart.rxBusy && ((this.cpu.data[UCSR0A] ?? 0) & RXC0) === 0) {
        if (this.usart.writeByte(this.rxQueue[0] ?? 0) !== false) this.rxQueue.shift();
      }
    }
  }
}
