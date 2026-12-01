import { IntlMessageFormat } from 'intl-messageformat';
import { en, type MessageKey } from './en.ts';

export type { MessageKey };

type Values = Record<string, string | number | Date>;

const LOCALE = 'en';
const cache = new Map<MessageKey, IntlMessageFormat>();

/** Formats a catalogue message. Launch is English-only; the catalogue is the seam for more languages. */
export function t(key: MessageKey, values?: Values): string {
  let format = cache.get(key);
  if (!format) {
    format = new IntlMessageFormat(en[key], LOCALE);
    cache.set(key, format);
  }
  return String(format.format(values));
}
