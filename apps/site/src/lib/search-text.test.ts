import { expect, it } from 'vitest';
import { normalise } from './search-text.ts';

it('matches superscripts and accented letters with their plain forms', () => {
  expect(normalise('I²C')).toBe(normalise('I2C'));
  expect(normalise('é')).toBe('e');
});

it('lowercases ordinary text and preserves spaces and empty input', () => {
  expect(normalise(' SPI Flash ')).toBe(' spi flash ');
  expect(normalise('')).toBe('');
});
