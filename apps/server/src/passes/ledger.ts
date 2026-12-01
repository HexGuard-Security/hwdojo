/** Pure Pass arithmetic (ADR 0004). */
export interface LedgerEntry {
  acquiredAt: Date;
  months: number;
  days: number;
  cancelled: boolean;
}

/** Adds calendar months in UTC, clamping to the month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/**
 * The Pass end date from the active entries, stacked in the order they were
 * acquired: each starts when it was acquired, or when the time before it runs
 * out, whichever is later. So buying early extends; a gap restarts from then.
 */
export function passEnd(entries: LedgerEntry[]): Date | null {
  let end: Date | null = null;
  for (const e of [...entries].sort((a, b) => a.acquiredAt.getTime() - b.acquiredAt.getTime())) {
    if (e.cancelled) continue;
    const start: Date = end && end > e.acquiredAt ? end : e.acquiredAt;
    end = new Date(addMonths(start, e.months).getTime() + e.days * 86_400_000);
  }
  return end;
}
