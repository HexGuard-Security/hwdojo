import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatMoney } from './format.ts';

const instant = new Date('2026-12-01T10:00:00Z');

describe('formatDate', () => {
  it('uses day, short month name and year', () => {
    expect(formatDate(instant)).toBe('1 Dec 2026');
  });

  it('respects the time zone at a day boundary', () => {
    const lateUtc = new Date('2026-12-01T20:00:00Z');
    expect(formatDate(lateUtc, 'Asia/Kolkata')).toBe('2 Dec 2026');
  });
});

describe('formatDateTime', () => {
  it('always shows the time zone', () => {
    expect(formatDateTime(instant, 'Asia/Kolkata')).toBe('1 Dec 2026, 15:30 GMT+5:30');
    expect(formatDateTime(instant, 'UTC')).toBe('1 Dec 2026, 10:00 UTC');
  });
});

describe('formatMoney', () => {
  it('formats INR with Western grouping and no trailing zeros', () => {
    expect(formatMoney(149_900, 'INR')).toBe('₹1,499');
    expect(formatMoney(10_000_000, 'INR')).toBe('₹100,000');
  });

  it('marks dollars as US dollars', () => {
    expect(formatMoney(1_900, 'USD')).toBe('US$19');
  });

  it('keeps cents when present', () => {
    expect(formatMoney(1_950, 'USD')).toBe('US$19.50');
  });

  it('can spell out the currency code', () => {
    expect(formatMoney(149_900, 'INR', 'code')).toBe('INR 1,499');
  });
});
