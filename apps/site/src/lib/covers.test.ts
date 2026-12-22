import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { labPhoto, pagePhoto, pathPhoto, splitTitle } from './covers.ts';
import labs from './lab-covers.json' with { type: 'json' };
import pages from './page-covers.json' with { type: 'json' };
import paths from './path-covers.json' with { type: 'json' };

describe('splitTitle', () => {
  it.each([
    ['Getting started', 'started', ['Getting ', 'started']],
    ['Reworded title', 'started', ['Reworded ', 'title']],
    ['Memory chips: from EEPROM to eMMC', undefined, ['Memory chips: ', 'from EEPROM to eMMC']],
    ['What a logic analyzer does', undefined, ['What a logic ', 'analyzer does']],
    ['Pricing', undefined, ['', 'Pricing']],
  ])('%s (%s)', (title, accent, parts) => {
    expect(splitTitle(title, accent)).toEqual(parts);
    expect(splitTitle(title, accent).join('')).toBe(title);
  });
});

it('every cover has both its image files, a colour and a credit', () => {
  const photos = [...pages.map(({ slug }) => pagePhoto(slug)), ...paths.map(({ slug }) => pathPhoto(slug)!), ...labs.map(({ slug }) => labPhoto(slug)!)];
  for (const { srcset, colour, by, link } of photos) {
    for (const file of srcset.split(', ')) expect(existsSync(new URL(`../../public${file.split(' ')[0]}`, import.meta.url)), file).toBe(true);
    expect(['lime', 'cyan', 'pink', 'green']).toContain(colour);
    expect(by).not.toBe('');
    expect(link).toMatch(/^https:\/\//);
  }
});

it('a page cover that does not exist fails the build', () => {
  expect(() => pagePhoto('nope')).toThrow('No page cover called nope');
  expect(pathPhoto('nope')).toBeUndefined();
});
