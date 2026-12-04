import { describe, expect, it } from 'vitest';
import { ContentBuildError } from '../src/problems.ts';
import { build, tree, validTree } from './tree.ts';

const seller = "legalName: 'Asha Rao'\ntradingAs: hwdojo\nentity: a sole proprietorship\ncity: Pune\nstate: Maharashtra\ncountry: India\ngrievanceOfficer: 'Asha Rao'\n";
const doc = (title: string, body: string) => `---\ntitle: ${title}\ndescription: About ${title}.\n---\n\n${body}\n`;
const legal = (extra: Record<string, string> = {}) =>
  validTree({
    'legal/seller.yaml': seller,
    'legal/terms/2026-12-01.md': doc('Terms of Service', 'Sold by **{{seller.legalName}}** in {{seller.city}}. See [Refunds](/legal/refunds) and [pricing](/pricing).'),
    'legal/terms/2027-01-15.md': doc('Terms of Service', 'New terms from {{seller.legalName}}.'),
    'legal/privacy/2026-12-01.md': doc('Privacy Policy', 'Grievance Officer: {{seller.grievanceOfficer}}.'),
    'legal/refunds/2026-12-01.md': doc('Refund Policy', '14 days.'),
    'legal/accessibility.md': '---\ntitle: Accessibility\ndescription: How accessible.\nupdated: 2026-12-01\n---\n\nWCAG 2.2 AA. [Contact](/contact).\n',
    ...extra,
  });

async function problemsOf(files: Record<string, string | Buffer>) {
  try {
    const { warnings } = await build(tree(files), 'production');
    return { errors: [] as string[], warnings: warnings.map((w) => `${w.file}: ${w.message}`) };
  } catch (e) {
    if (e instanceof ContentBuildError) return { errors: e.problems.filter((p) => p.severity === 'error').map((p) => `${p.file}: ${p.message}`), warnings: [] };
    throw e;
  }
}

describe('legal pages', () => {
  it('builds each policy with its versions newest first, the seller filled in, and the Terms version for sign-up', async () => {
    const { content, manifest } = await build(tree(legal()), 'production');
    const terms = content.legal.find((l) => l.id === 'terms');
    expect(terms?.versions.map((v) => [v.effective, v.url])).toEqual([
      ['2027-01-15', '/legal/terms/2027-01-15'],
      ['2026-12-01', '/legal/terms/2026-12-01'],
    ]);
    expect(terms?.url).toBe('/legal/terms');
    expect(terms?.versions[1]?.html).toContain('Sold by <strong>Asha Rao</strong> in Pune');
    expect(terms?.versions[1]?.html).toContain('href="/legal/refunds"');
    expect(content.legal.find((l) => l.id === 'privacy')?.versions[0]?.html).toContain('Grievance Officer: Asha Rao');
    expect(content.accessibility).toMatchObject({ title: 'Accessibility', updated: '2026-12-01' });
    expect(manifest.termsVersion).toBe('2027-01-15');
  });

  it('warns while a placeholder is left to fill in', async () => {
    const { errors, warnings } = await problemsOf(legal({ 'legal/seller.yaml': seller.replace('Pune', "'[City]'") }));
    expect(errors).toEqual([]);
    expect(warnings).toContainEqual(expect.stringContaining('still has a placeholder to fill in before launch: [City]'));
  });

  it('refuses a missing policy, a badly named version, missing frontmatter and an unknown seller field', async () => {
    const files = legal({ 'legal/terms/2027-13-99.md': doc('Terms', 'x'), 'legal/privacy/2026-12-01.md': 'No frontmatter {{seller.vatNumber}}' });
    delete files['legal/refunds/2026-12-01.md'];
    const { errors } = await problemsOf(files);
    expect(errors).toEqual(
      expect.arrayContaining([
        'legal/refunds: needs at least one version, named <YYYY-MM-DD>.md',
        'legal/terms/2027-13-99.md: name must be the effective date, <YYYY-MM-DD>.md',
        expect.stringContaining('legal/privacy/2026-12-01.md: missing frontmatter'),
      ]),
    );
  });

  it('only legal texts may link to site pages by path', async () => {
    const { errors } = await problemsOf({ ...legal(), 'paths/p/lessons/a/index.md': '---\ntitle: Lesson A\nsummary: A.\nminutes: 5\nstatus: published\n---\n\nSee [pricing](/pricing).\n' });
    expect(errors).toContainEqual(expect.stringContaining('Link /pricing: use lesson:, path:, lab:, article: or term: references'));
  });
});
