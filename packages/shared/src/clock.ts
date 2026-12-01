/**
 * The only source of "now" for server code, so tests can control time
 * (Pass expiry, reminders, rate limits).
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** A clock frozen at `at`; `advance` moves it forward by milliseconds. */
export function fixedClock(at: Date): Clock & { advance(ms: number): void } {
  let current = at.getTime();
  return {
    now: () => new Date(current),
    advance: (ms) => {
      current += ms;
    },
  };
}
