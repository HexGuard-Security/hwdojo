import { describe, expect, it } from 'vitest';
import { addMonths, passEnd } from './ledger.ts';

const d = (iso: string) => new Date(iso);
const entry = (acquired: string, months: number, days = 0, cancelled = false) => ({ acquiredAt: d(acquired), months, days, cancelled });

describe('addMonths', () => {
  it('adds calendar months and clamps to the end of shorter months', () => {
    expect(addMonths(d('2026-12-01T10:00:00Z'), 3).toISOString()).toBe('2027-03-01T10:00:00.000Z');
    expect(addMonths(d('2027-01-31T00:00:00Z'), 1).toISOString()).toBe('2027-02-28T00:00:00.000Z');
    expect(addMonths(d('2028-01-31T00:00:00Z'), 1).toISOString()).toBe('2028-02-29T00:00:00.000Z');
  });
});

describe('passEnd', () => {
  it('has no end without entries', () => {
    expect(passEnd([])).toBeNull();
  });

  it('a 3-month Purchase runs 3 calendar months from when it was bought', () => {
    expect(passEnd([entry('2026-12-01T00:00:00Z', 3)])?.toISOString()).toBe('2027-03-01T00:00:00.000Z');
  });

  it('buying again while a Pass is current extends it from its end', () => {
    expect(passEnd([entry('2026-12-01T00:00:00Z', 3), entry('2027-01-15T00:00:00Z', 12)])?.toISOString()).toBe('2028-03-01T00:00:00.000Z');
  });

  it('buying after a Pass ran out starts from the new Purchase', () => {
    expect(passEnd([entry('2026-01-01T00:00:00Z', 3), entry('2026-12-01T00:00:00Z', 3)])?.toISOString()).toBe('2027-03-01T00:00:00.000Z');
  });

  it('a cancelled entry (Refund or revoked Grant) gives nothing, and later entries move up', () => {
    const entries = [entry('2026-12-01T00:00:00Z', 3, 0, true), entry('2027-01-15T00:00:00Z', 3)];
    expect(passEnd(entries)?.toISOString()).toBe('2027-04-15T00:00:00.000Z');
  });

  it('Grants add days, stacked the same way', () => {
    expect(passEnd([entry('2026-12-01T00:00:00Z', 3), entry('2026-12-02T00:00:00Z', 0, 30)])?.toISOString()).toBe('2027-03-31T00:00:00.000Z');
  });

  it('order of acquisition decides, not the order rows are read in', () => {
    const a = entry('2027-01-15T00:00:00Z', 12);
    const b = entry('2026-12-01T00:00:00Z', 3);
    expect(passEnd([a, b])?.toISOString()).toBe('2028-03-01T00:00:00.000Z');
  });
});
