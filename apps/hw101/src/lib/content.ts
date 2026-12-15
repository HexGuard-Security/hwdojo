import { getCollection, type CollectionEntry } from 'astro:content';

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' });

export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const longDate = (d: Date) => DAY.format(d);

/** "19–21 February 2026", "28 February – 3 March 2027", or just the year when dates aren't on record. */
export function villageDates(v: CollectionEntry<'villages'>['data']): string {
  const { start, end, year } = v;
  if (!start) return String(year);
  if (!end || iso(start) === iso(end)) return longDate(start);
  if (start.getUTCMonth() === end.getUTCMonth()) return `${start.getUTCDate()}–${end.getUTCDate()} ${MONTH.format(end)} ${end.getUTCFullYear()}`;
  return `${start.getUTCDate()} ${MONTH.format(start)} – ${longDate(end)}`;
}

const villageSortKey = (v: CollectionEntry<'villages'>) => (v.data.start ? iso(v.data.start) : `${v.data.year}-00-00`);

/** Newest first. */
export async function villages() {
  return (await getCollection('villages')).sort((a, b) => villageSortKey(b).localeCompare(villageSortKey(a)));
}

/** The next village if one hasn't ended yet (soonest first), else the latest one. */
export async function featuredVillage(today = new Date()) {
  const all = await villages();
  const upcoming = all.filter((v) => v.data.end && v.data.end >= today).reverse();
  return upcoming[0] ? { village: upcoming[0], upcoming: true } : all[0] ? { village: all[0], upcoming: false } : null;
}

export async function news() {
  return (await getCollection('news')).sort((a, b) => b.data.date.getTime() - a.data.date.getTime() || a.id.localeCompare(b.id));
}

export async function talks() {
  return (await getCollection('talks')).sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

export async function crew() {
  return (await getCollection('crew')).sort((a, b) => a.data.order - b.data.order);
}
