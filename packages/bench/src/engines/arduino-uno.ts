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
import { loadHex } from '../hex.ts';
import type { BoardEngine, EngineListener } from './engine.ts';

const FREQ_HZ = 16_000_000;
const LED_BIT = 5; // PB5, Arduino pin 13, the on-board "L" LED

/** Arduino Uno (ATmega328P @ 16 MHz) on avr8js. The USB serial port is USART0. */
export class ArduinoUno implements BoardEngine {
  readonly id = 'arduino-uno';
  readonly frequency = FREQ_HZ;
  private cpu: CPU;
  private usart: AVRUSART;
  private led = false;

  constructor(hex: string, emit: EngineListener) {
    this.cpu = new CPU(loadHex(hex));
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
      }
    });
    this.usart.onByteTransmit = (byte) => emit({ type: 'serial', port: 'usb', text: String.fromCharCode(byte), at: this.millis() });
  }

  millis(): number {
    return (this.cpu.cycles / FREQ_HZ) * 1000;
  }

  run(cycles: number): void {
    const end = this.cpu.cycles + cycles;
    while (this.cpu.cycles < end) {
      avrInstruction(this.cpu);
      this.cpu.tick();
    }
  }
}
