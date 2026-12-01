import type { BenchCommand, BenchEvent, EventBatch } from './protocol.ts';

export type BenchListener = (events: BenchEvent[]) => void;

/**
 * Main-thread side of a Bench: owns the Worker and fans events out to panels.
 * Reset throws the Worker away and boots a new one from the firmware already in memory.
 */
export class BenchHost {
  private worker: Worker | null = null;
  private listeners = new Set<BenchListener>();
  private board: string;
  private firmware: { format: 'hex'; data: string };
  private createWorker: () => Worker;

  constructor(board: string, firmware: { format: 'hex'; data: string }, createWorker: () => Worker) {
    this.board = board;
    this.firmware = firmware;
    this.createWorker = createWorker;
  }

  start(): void {
    this.worker = this.createWorker();
    this.worker.onmessage = (m: MessageEvent<EventBatch>) => this.emit(m.data.events);
    this.worker.onerror = (e) => this.emit([{ type: 'error', message: e.message || 'The Bench stopped unexpectedly.' }]);
    this.send({ type: 'boot', board: this.board, firmware: this.firmware });
  }

  reset(): void {
    this.dispose();
    this.start();
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  send(command: BenchCommand): void {
    this.worker?.postMessage(command);
  }

  subscribe(listener: BenchListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(events: BenchEvent[]): void {
    for (const l of this.listeners) l(events);
  }
}
