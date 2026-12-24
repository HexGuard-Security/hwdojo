/**
 * The Bench's Worker protocol: panels send commands, the Worker (emulator + Tool
 * models) answers with batches of tool-level events. Plain structured-clone data.
 */
/** A firmware image: Intel HEX text, or raw flash bytes (base64), as the server patches it. */
export type Firmware = { format: 'hex'; data: string } | { format: 'bin'; data: string };

export type BenchCommand =
  /** Load firmware into a fresh Board and start running. */
  | { type: 'boot'; board: string; firmware: Firmware }
  /** Bytes typed into a serial port (unused by blink-serial; here for the protocol's shape). */
  | { type: 'serial-write'; port: string; bytes: number[] }
  | { type: 'pause' }
  | { type: 'resume' }
  /** Put a Tool's lead on a pad (null: take it off). */
  | { type: 'attach'; tool: string; lead: string; pad: string | null }
  /** Change a Tool setting, e.g. the UART adapter's baud. */
  | { type: 'set'; tool: string; key: string; value: number }
  /** Text typed into a Tool's terminal (the UART adapter's TX). */
  | { type: 'tool-input'; tool: string; text: string }
  /** Capture a logic-analyzer trace or refresh a probe/counter sample. */
  | { type: 'capture'; tool: string }
  /**
   * A file the Learner brought to the Bench: opened from their computer, or a
   * dump they patched in the Dump viewer. It joins the Bench's files, so the SWD
   * probe's flash write_image can use it. `address` is where its bytes belong
   * (a patched dump keeps its dump's; an opened file says 0).
   */
  | { type: 'add-file'; name: string; source: FileSource; address: number; data: Uint8Array };

/** Where a Bench file came from: a Tool's dump, a file the Learner opened, or a dump they patched. */
export type FileSource = 'swd-probe' | 'spi-programmer' | 'opened' | 'patched';

export type BenchEvent =
  | { type: 'booted'; board: string; at: number }
  /** A board output such as an LED changed. `at` is emulated time in milliseconds. */
  | { type: 'led'; id: string; on: boolean; at: number }
  /** Text a Board port or Tool produced, already decoded. */
  | { type: 'serial'; port: string; text: string; at: number }
  | { type: 'wired'; tool: string; lead: string; pad: string | null; at: number }
  | { type: 'setting'; tool: string; key: string; value: number; at: number }
  /** A multimeter reading in volts, or null when there's no reference to read against. */
  | { type: 'meter'; tool: string; volts: number | null; at: number }
  /** Last digital level (null without a valid reference) and rising edges across the whole sampled window. */
  | { type: 'sample'; tool: 'logic-probe' | 'frequency-counter'; level: 0 | 1 | null; rises: number; durationUs: number; at: number }
  | {
      type: 'capture';
      tool: string;
      channel: string | null;
      grounded: boolean;
      idle: 0 | 1;
      durationUs: number;
      edges: { us: number; level: 0 | 1 }[];
      measurements: import('./uart.ts').Measurements | null;
      /** The decoder used, every channel's level, and what it decoded (I2C and SPI). */
      decoder?: 'uart' | 'i2c' | 'spi' | 'wiegand';
      channels?: { lead: string; pad: string | null; idle: 0 | 1; edges: { us: number; level: 0 | 1 }[] }[];
      annotations?: import('./analyzer.ts').Annotation[];
      decoded?: string;
      /** SPI transactions drawn with only their first bytes, numbered from 1 in trace order. Left out when none were, or when CS and CLK weren't measured. */
      shortened?: { transaction: number; shown: number; total: number }[];
      at: number;
    }
  /** The SWD probe's view of the target: connected (with its IDCODE), and whether the core is halted. */
  | { type: 'debug'; tool: string; connected: boolean; halted: boolean; idcode: number | null; at: number }
  /** A file on the Bench (a Tool's dump, or one the Learner added), held in memory to download, inspect or write back. */
  | { type: 'artifact'; tool: FileSource; name: string; address: number; data: Uint8Array; at: number }
  /**
   * The SWD probe wrote to the target: words over the bus (`memory`, into SRAM
   * or a peripheral) or a file into flash. `verified`: flash read back as written.
   */
  | { type: 'write'; tool: string; kind: 'memory' | 'flash'; address: number; size: number; file: string | null; verified: boolean; at: number }
  /** A platform failure inside the Worker (never a firmware fault, which stays in the simulation). */
  | { type: 'error'; message: string };

export interface EventBatch {
  type: 'events';
  events: BenchEvent[];
}
