import type { BenchEvent } from '../protocol.ts';

export type EngineListener = (event: BenchEvent) => void;

/** One emulated Board, advanced in clock cycles. */
export interface BoardEngine {
  readonly id: string;
  readonly frequency: number;
  /** Emulated time since boot. */
  millis(): number;
  run(cycles: number): void;
}
