import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { build, tree, validTree } from './tree.ts';

const legal = resolve(import.meta.dirname, '../../../content/legal');
const policyFiles = readdirSync(resolve(legal, 'privacy')).sort();
const versions = policyFiles.filter((name) => /^\d{4}-\d{2}-\d{2}\.md$/.test(name));
const policy = (name: string) => readFileSync(resolve(legal, 'privacy', name), 'utf8');
const newest = policy(versions.at(-1)!);

describe('published Privacy Policy versions', () => {
  it('keeps review material out of the published policy directory', () => {
    expect(policyFiles).toEqual(versions);
    for (const name of versions) {
      expect(policy(name), name).not.toMatch(/<!--\s*DRAFT|\[(?:confirm|insert|TBD|TODO)\b/i);
    }
  });

  it('builds dated versions newest first and renders the retention table', async () => {
    const files = Object.fromEntries(versions.map((name) => [`legal/privacy/${name}`, policy(name)]));
    const { content } = await build(
      tree(
        validTree({
          ...files,
          'legal/seller.yaml': readFileSync(resolve(legal, 'seller.yaml'), 'utf8'),
          'legal/terms/2026-12-01.md': readFileSync(resolve(legal, 'terms/2026-12-01.md'), 'utf8'),
          'legal/refunds/2026-12-01.md': readFileSync(resolve(legal, 'refunds/2026-12-01.md'), 'utf8'),
          'legal/accessibility.md': readFileSync(resolve(legal, 'accessibility.md'), 'utf8'),
        }),
      ),
      'test',
    );
    const privacy = content.legal.find((l) => l.id === 'privacy')!;
    expect(privacy.versions.map((v) => v.effective)).toEqual(versions.map((name) => name.slice(0, 10)).reverse());
    const html = privacy.versions[0]!.html;
    expect(html).toMatch(/<td>Email record<\/td>\s*<td>90 days<\/td>/);
    expect(html).toMatch(/<td>Contact messages, and invitations sent through hw101\.me<\/td>\s*<td>12 months<\/td>/);
  });

  it('covers HW101 images, emails and badges in the newest version', () => {
    for (const words of ['Images you add to HW101 forum posts', 'without the details a camera records', 'village badges', 'weekly HW101 digest', 'without signing in', '**Email record:**', '| Email record | 90 days |']) expect(newest, words).toContain(words);
    expect(newest).not.toContain('The only optional email');
  });

  it('keeps the previous HW101 policy available as published', () => {
    const previous = policy('2026-12-16.md');
    expect(previous).toContain('| HW101 profile (handle, display name, bio, links, Code of Conduct acceptance)');
    expect(previous).not.toContain('weekly HW101 digest');
    expect(newest).toContain('consent (the weekly HW101 digest only)');
  });
});
