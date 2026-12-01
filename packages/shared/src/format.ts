/**
 * One format everywhere, in English, that neither Indian nor US readers can
 * misread: "1 Dec 2026". Times always carry a time zone. Currencies are
 * formatted by code with Western digit grouping.
 */
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function dateFormat(timeZone: string, withTime: boolean): Intl.DateTimeFormat {
  const key = `${timeZone}|${withTime}`;
  let f = dateFormats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone,
      ...(withTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' } : {}),
    });
    dateFormats.set(key, f);
  }
  return f;
}

/** "1 Dec 2026" in the given IANA time zone (default UTC). */
export function formatDate(date: Date, timeZone = 'UTC'): string {
  return dateFormat(timeZone, false).format(date);
}

/** "1 Dec 2026, 15:30 GMT+5:30": always with a time zone. */
export function formatDateTime(date: Date, timeZone: string): string {
  return dateFormat(timeZone, true).format(date);
}

export type Currency = 'INR' | 'USD';

/**
 * Formats an amount in minor units (paise, cents).
 * `symbol` gives "₹1,499" / "US$19"; `code` gives "INR 1,499" for Receipts.
 */
export function formatMoney(minorUnits: number, currency: Currency, display: 'symbol' | 'code' = 'symbol'): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency,
    currencyDisplay: display,
    trailingZeroDisplay: 'stripIfInteger',
  })
    .format(minorUnits / 100)
    .replace(/\u00a0/g, ' ');
}
