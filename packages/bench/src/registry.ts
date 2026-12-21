/**
 * The Board and Tool registries: closed sets defined by the platform. A Lab can
 * only name Boards and Tools listed here (the content build checks). Plain data,
 * so the content build can import it without loading any emulator.
 */

/** What a pad carries electrically. */
export type PadSignal = 'gnd' | 'vcc' | 'uart-tx' | 'uart-rx' | 'led' | 'swdio' | 'swclk' | 'nc' | 'spi-cs' | 'spi-clk' | 'spi-mosi' | 'spi-miso' | 'reset' | 'i2c-sda' | 'i2c-scl' | 'can-h' | 'can-l' | 'wiegand-d0' | 'wiegand-d1' | 'vcc-1v8' | 'vcc-5v';

export interface PadInfo {
  id: string;
  signal: PadSignal;
}

export interface BoardInfo {
  id: string;
  name: string;
  engine: 'avr8js' | 'rp2040js';
  mcu: string;
  /** Tool ids a Lab may include in its starting kit. Passive instruments can also be added at the desk. */
  tools: string[];
  /** Test pads the Learner can attach Tool leads to (labels are deliberately neutral). */
  pads: PadInfo[];
  /** The Board's own USB serial port (an Uno), shown as a console without any Tool. */
  usbSerial: boolean;
  /** The console UART's I/O voltage (its logic high), when it isn't 3.3 V. */
  ioVolts?: number;
}

export const BOARDS: Record<string, BoardInfo> = {
  'arduino-uno': {
    id: 'arduino-uno',
    name: 'Arduino Uno',
    engine: 'avr8js',
    mcu: 'ATmega328P',
    tools: ['multimeter', 'logic-analyzer'],
    pads: [
      { id: 'GND', signal: 'gnd' },
      { id: '5V', signal: 'vcc-5v' },
      { id: '3V3', signal: 'vcc' },
      { id: 'D1', signal: 'uart-tx' },
      { id: 'D13', signal: 'led' },
    ],
    usbSerial: true,
    ioVolts: 5,
  },
  'hwdojo-cam': {
    id: 'hwdojo-cam',
    name: 'hwdojo-cam IP camera',
    engine: 'avr8js',
    mcu: 'ATmega328P',
    tools: ['uart-adapter', 'multimeter', 'logic-analyzer'],
    // Not in VCC/GND/TX/RX order: the layout mustn't be guessable from position.
    pads: [
      { id: 'P1', signal: 'uart-rx' },
      { id: 'P2', signal: 'uart-tx' },
      { id: 'P3', signal: 'gnd' },
      { id: 'P4', signal: 'vcc' },
    ],
    usbSerial: false,
  },
  'hwdojo-securegate': {
    id: 'hwdojo-securegate',
    name: 'SecureGate access controller',
    engine: 'rp2040js',
    mcu: 'RP2040',
    tools: ['swd-probe', 'multimeter'],
    // A five-pad debug header: SWD, ground, power and one pad that goes nowhere. Not in a guessable order.
    pads: [
      { id: 'J1', signal: 'swclk' },
      { id: 'J2', signal: 'gnd' },
      { id: 'J3', signal: 'nc' },
      { id: 'J4', signal: 'swdio' },
      { id: 'J5', signal: 'vcc' },
    ],
    usbSerial: false,
  },
  'hwdojo-doorlock': {
    id: 'hwdojo-doorlock',
    name: 'DoorLock controller',
    engine: 'rp2040js',
    mcu: 'RP2040',
    tools: ['uart-adapter', 'swd-probe', 'multimeter'],
    // One six-pad test header carrying the console UART and SWD, in no guessable order.
    pads: [
      { id: 'TP1', signal: 'uart-tx' },
      { id: 'TP2', signal: 'swdio' },
      { id: 'TP3', signal: 'gnd' },
      { id: 'TP4', signal: 'uart-rx' },
      { id: 'TP5', signal: 'swclk' },
      { id: 'TP6', signal: 'vcc' },
    ],
    usbSerial: false,
  },
  'hwdojo-router': {
    id: 'hwdojo-router',
    name: 'hwdojo-router home router',
    engine: 'rp2040js',
    mcu: 'RP2040',
    tools: ['spi-programmer', 'multimeter', 'uart-adapter', 'logic-analyzer'],
    // The SPI flash chip U3 in a SOIC-8 package: its pins in their datasheet order (pin 1 by the dot).
    // WP# and HOLD# are tied high on the board. Then the processor's reset test point and a
    // four-pad console header, in no guessable order.
    pads: [
      { id: 'U3-1', signal: 'spi-cs' },
      { id: 'U3-2', signal: 'spi-miso' },
      { id: 'U3-3', signal: 'vcc' },
      { id: 'U3-4', signal: 'gnd' },
      { id: 'U3-5', signal: 'spi-mosi' },
      { id: 'U3-6', signal: 'spi-clk' },
      { id: 'U3-7', signal: 'vcc' },
      { id: 'U3-8', signal: 'vcc' },
      { id: 'TP1', signal: 'reset' },
      { id: 'J1', signal: 'uart-rx' },
      { id: 'J2', signal: 'gnd' },
      { id: 'J3', signal: 'uart-tx' },
      { id: 'J4', signal: 'vcc' },
    ],
    usbSerial: false,
  },
  'hwdojo-keypad': {
    id: 'hwdojo-keypad',
    name: 'hwdojo-keypad door access keypad',
    engine: 'rp2040js',
    mcu: 'RP2040',
    tools: ['i2c-adapter', 'multimeter', 'uart-adapter', 'logic-analyzer'],
    // The settings EEPROM U2 (a 24C02 in an 8-pin SOIC): A0–A2 and WP tied to ground (address
    // 0x50, writable), then the console header, in no guessable order.
    pads: [
      { id: 'U2-1', signal: 'gnd' },
      { id: 'U2-2', signal: 'gnd' },
      { id: 'U2-3', signal: 'gnd' },
      { id: 'U2-4', signal: 'gnd' },
      { id: 'U2-5', signal: 'i2c-sda' },
      { id: 'U2-6', signal: 'i2c-scl' },
      { id: 'U2-7', signal: 'gnd' },
      { id: 'U2-8', signal: 'vcc' },
      { id: 'J1', signal: 'uart-tx' },
      { id: 'J2', signal: 'vcc' },
      { id: 'J3', signal: 'uart-rx' },
      { id: 'J4', signal: 'gnd' },
    ],
    usbSerial: false,
  },
  'hwdojo-node': {
    id: 'hwdojo-node',
    name: 'hwdojo-node industrial sensor node',
    engine: 'rp2040js',
    mcu: 'RP2040',
    tools: ['can-adapter', 'multimeter', 'uart-adapter'],
    // The field connector X1 (a 4-way terminal block: CAN high, CAN low, ground, 3.3 V out), then the
    // console header, in no guessable order. An MCP2515 on SPI0 and a transceiver sit behind X1.
    pads: [
      { id: 'X1-1', signal: 'vcc' },
      { id: 'X1-2', signal: 'can-l' },
      { id: 'X1-3', signal: 'gnd' },
      { id: 'X1-4', signal: 'can-h' },
      { id: 'J1', signal: 'gnd' },
      { id: 'J2', signal: 'uart-tx' },
      { id: 'J3', signal: 'uart-rx' },
    ],
    usbSerial: false,
  },
  'hwdojo-door': {
    id: 'hwdojo-door',
    name: 'hwdojo-door access controller',
    engine: 'rp2040js',
    mcu: 'RP2040',
    tools: ['logic-analyzer', 'multimeter', 'uart-adapter'],
    // The reader's cable on terminal block X1 (Wiegand D0 and D1 from the door reader, ground, the
    // reader's supply), then the controller's console header, in no guessable order.
    pads: [
      { id: 'X1-1', signal: 'vcc' },
      { id: 'X1-2', signal: 'wiegand-d1' },
      { id: 'X1-3', signal: 'gnd' },
      { id: 'X1-4', signal: 'wiegand-d0' },
      { id: 'J1', signal: 'uart-rx' },
      { id: 'J2', signal: 'gnd' },
      { id: 'J3', signal: 'uart-tx' },
    ],
    usbSerial: false,
  },
  'hwdojo-plug': {
    id: 'hwdojo-plug',
    name: 'hwdojo-plug smart plug',
    engine: 'rp2040js',
    mcu: 'ESP32 (simulated)',
    tools: ['spi-programmer', 'multimeter', 'uart-adapter'],
    // An ESP32 plug's external SPI flash U2 (SOIC-8, pin 1 by the dot), the module's EN (reset) test
    // point, and a three-pad console header in no guessable order. The Bench runs the plug on an
    // RP2040 core; its flash is laid out as ESP-IDF lays out an ESP32's.
    pads: [
      { id: 'U2-1', signal: 'spi-cs' },
      { id: 'U2-2', signal: 'spi-miso' },
      { id: 'U2-3', signal: 'vcc' },
      { id: 'U2-4', signal: 'gnd' },
      { id: 'U2-5', signal: 'spi-mosi' },
      { id: 'U2-6', signal: 'spi-clk' },
      { id: 'U2-7', signal: 'vcc' },
      { id: 'U2-8', signal: 'vcc' },
      { id: 'EN', signal: 'reset' },
      { id: 'J1', signal: 'uart-tx' },
      { id: 'J2', signal: 'gnd' },
      { id: 'J3', signal: 'uart-rx' },
    ],
    usbSerial: false,
  },
  'hwdojo-thermostat': {
    id: 'hwdojo-thermostat',
    name: 'hwdojo-thermostat smart thermostat',
    engine: 'rp2040js',
    mcu: 'RP2040',
    tools: ['multimeter', 'uart-adapter'],
    // One six-pad service header J5 beside the power section: the 5 V input, the 3.3 V rail for the
    // display and radio, the 1.8 V rail that powers the processor's I/O bank, ground, and the console
    // UART, which runs at 1.8 V logic. In no guessable order.
    pads: [
      { id: 'J5-1', signal: 'vcc-5v' },
      { id: 'J5-2', signal: 'uart-tx' },
      { id: 'J5-3', signal: 'vcc' },
      { id: 'J5-4', signal: 'gnd' },
      { id: 'J5-5', signal: 'uart-rx' },
      { id: 'J5-6', signal: 'vcc-1v8' },
    ],
    usbSerial: false,
    ioVolts: 1.8,
  },
};

export interface ToolInfo {
  id: string;
  name: string;
  /** Lead names, in the order they're listed. */
  leads: string[];
  /** The Tool prints text (gets a console tab). */
  console: boolean;
}

/** A fixed pool keeps lead identities stable when a meter returns to the palette. */
export const BENCH_METERS: readonly string[] = ['multimeter', 'multimeter-2', 'multimeter-3', 'multimeter-4'];

export const TOOLS: Record<string, ToolInfo> = {
  'uart-adapter': { id: 'uart-adapter', name: 'UART adapter', leads: ['GND', 'RX', 'TX'], console: true },
  ...Object.fromEntries(BENCH_METERS.map((id, i) => [id, { id, name: i ? `Multimeter ${i + 1}` : 'Multimeter', leads: ['COM', 'V'], console: false }])),
  'logic-probe': { id: 'logic-probe', name: 'Logic probe', leads: ['GND', 'IN'], console: false },
  'frequency-counter': { id: 'frequency-counter', name: 'Frequency counter', leads: ['GND', 'IN'], console: false },
  'logic-analyzer': { id: 'logic-analyzer', name: 'Logic analyzer', leads: ['GND', 'CH0', 'CH1', 'CH2', 'CH3'], console: false },
  'swd-probe': { id: 'swd-probe', name: 'SWD probe', leads: ['GND', 'SWDIO', 'SWCLK'], console: true },
  // A CH341A-style programmer on an SOIC-8 test clip, driven with flashrom-style commands. RST is a
  // spare lead to hold the board's processor in reset while reading.
  // A USB I2C adapter (Bus Pirate, or i2c-tools on a small Linux board) with a bus sniffer.
  'i2c-adapter': { id: 'i2c-adapter', name: 'I2C adapter', leads: ['GND', 'SDA', 'SCL'], console: true },
  // A USB-CAN adapter (CANable-style) driven with SocketCAN and can-utils.
  'can-adapter': { id: 'can-adapter', name: 'CAN adapter', leads: ['GND', 'CANH', 'CANL'], console: true },
  'spi-programmer': { id: 'spi-programmer', name: 'SPI flash programmer', leads: ['GND', 'VCC', 'CS', 'CLK', 'MOSI', 'MISO', 'RST'], console: true },
};

/** Baud rates the UART adapter offers. */
export const BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400];

/** The UART adapter's I/O voltage jumper, in millivolts (3.3 V is the default). */
export const IO_LEVELS = [3300, 1800];
