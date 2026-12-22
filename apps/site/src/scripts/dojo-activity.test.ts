import { describe, expect, it } from 'vitest';
import { activityDays } from './dojo-activity.ts';

describe('learning activity', () => {
  it('starts on a Monday eleven weeks back, includes today and stops before future days', () => {
    const monday = new Date(2027, 0, 4, 12);
    const empty = activityDays([], monday);
    expect(empty).toHaveLength(78);
    expect(empty[0]!.date).toEqual(new Date(2026, 9, 19));
    expect(empty.at(-1)!.date).toEqual(new Date(2027, 0, 4));
    expect(empty.every((day) => day.count === 0)).toBe(true);
    expect(activityDays([], new Date(2027, 0, 10))).toHaveLength(84);
  });

  it('groups by local day, counts an instant once and ignores invalid and out-of-range records', () => {
    const day = new Date(2026, 10, 1, 0, 0, 1);
    const dates = activityDays([
      new Date(2026, 9, 31, 23, 59, 59).toISOString(),
      day.toISOString(), day.toUTCString(),
      new Date(2026, 10, 1, 6).toISOString(),
      new Date(2026, 10, 1, 16).toISOString(),
      new Date(2026, 0, 1).toISOString(),
      'invalid',
    ], new Date(2026, 10, 1, 12));
    expect(dates.filter((day) => day.count)).toEqual([
      { date: new Date(2026, 9, 31), count: 1 },
      { date: new Date(2026, 10, 1), count: 2 },
    ]);
  });
});
