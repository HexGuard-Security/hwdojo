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
  | { type: 'resume' };

export type BenchEvent =
  | { type: 'booted'; board: string; at: number }
  /** A board output such as an LED changed. `at` is emulated time in milliseconds. */
  | { type: 'led'; id: string; on: boolean; at: number }
  /** Text a Board port or Tool produced, already decoded. */
  | { type: 'serial'; port: string; text: string; at: number }
  /** A platform failure inside the Worker (never a firmware fault, which stays in the simulation). */
  | { type: 'error'; message: string };

export interface EventBatch {
  type: 'events';
  events: BenchEvent[];
}
