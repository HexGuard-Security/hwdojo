/// <reference lib="webworker" />
import { BenchCore } from './core.ts';
import type { BenchCommand, EventBatch } from './protocol.ts';

/**
 * The Bench Worker: one per Bench. Runs the emulator off the main thread in
 * ~16 ms slices of emulated time and posts batched events about 20 times a second.
 */
const core = new BenchCore();
const SLICE_MS = 16;
let lastPost = 0;

self.onmessage = (message: MessageEvent<BenchCommand>) => {
  try {
    core.handle(message.data);
  } catch (error) {
    post({ type: 'events', events: [{ type: 'error', message: String(error) }] });
  }
};

function post(batch: EventBatch): void {
  (self as unknown as Worker).postMessage(batch);
}

function loop(): void {
  const started = performance.now();
  try {
    core.advance(SLICE_MS);
  } catch (error) {
    post({ type: 'events', events: [{ type: 'error', message: String(error) }] });
    return;
  }
  if (started - lastPost >= 50) {
    const events = core.drain();
    if (events.length) post({ type: 'events', events });
    lastPost = started;
  }
  // Keep emulated time close to wall time; never starve the Worker's message queue.
  const spent = performance.now() - started;
  setTimeout(loop, Math.max(0, SLICE_MS - spent));
}
loop();
