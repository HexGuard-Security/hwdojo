import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { build, tree, validTree } from './tree.ts';

// The Privacy Policy draft for marketing email (spec #139, ticket #172): kept outside content/ until
// the lawyer review, it must drop in as a dated version unchanged.
const repo = resolve(import.meta.dirname, '../../..');
const draft = readFileSync(resolve(repo, 'docs/legal/privacy-draft.md'), 'utf8').replace(/^<!--[\s\S]*?-->\n/, '');
const current = readFileSync(resolve(repo, 'content/legal/privacy/2026-12-01.md'), 'utf8');
const seller = readFileSync(resolve(repo, 'content/legal/seller.yaml'), 'utf8');

describe('the Privacy Policy draft', () => {
  it('is marked for lawyer review and isn’t in content/legal, so no build shows it', () => {
    expect(readFileSync(resolve(repo, 'docs/legal/privacy-draft.md'), 'utf8')).toMatch(/^<!--\s+DRAFT for lawyer review/);
  });

  it('builds as a dated Privacy version through the existing legal pages, with the new retention rows', async () => {
    const docs = (p: string) => `---\ntitle: ${p}\ndescription: About ${p}.\n---\n\nText.\n`;
    const { content } = await build(
      tree(
        validTree({
          'legal/seller.yaml': seller,
          'legal/terms/2026-12-01.md': docs('Terms of Service'),
          'legal/refunds/2026-12-01.md': docs('Refund Policy'),
          'legal/privacy/2026-12-01.md': current,
          'legal/privacy/2027-03-01.md': draft,
          'legal/accessibility.md': '---\ntitle: Accessibility\ndescription: How accessible.\nupdated: 2026-12-01\n---\n\nWCAG 2.2 AA.\n',
        }),
      ),
      'test',
    );
    const privacy = content.legal.find((l) => l.id === 'privacy')!;
    expect(privacy.versions.map((v) => v.effective)).toEqual(['2027-03-01', '2026-12-01']);
    const html = privacy.versions[0]!.html;
    expect(html).toMatch(/<td>Email record<\/td>\s*<td>90 days<\/td>/);
    expect(html).toMatch(/<td>Support conversations \(your messages and our replies\)<\/td>\s*<td>12 months from the last message or reply<\/td>/);
    expect(html).toContain('Marketing email');
    expect(html).toContain('consent (marketing email only)');
    expect(html).toMatch(/no tracking pixels/);
  });
});
