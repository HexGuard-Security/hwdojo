import { describe, expect, it } from 'vitest';
import { EMAIL_PREVIEWS } from './previews.ts';
import { DARK_CSS, EMAIL_LOGO } from './templates.ts';

// Every template's subject, plain-text part and HTML part, as sent. Review snapshot diffs like copy changes.
describe('email templates', () => {
  for (const [name, render] of Object.entries(EMAIL_PREVIEWS)) {
    it(name, async () => {
      const email = await render();
      expect(email.subject).toMatchSnapshot('subject');
      expect(email.text).toMatchSnapshot('text');
      expect(email.html).toMatchSnapshot('html');

      // Always a plain-text part, with the email's heading or first line in it.
      expect(email.text.trim().length).toBeGreaterThan(20);

      // The one frame: the wordmark, dark mode, and the colour-scheme meta.
      expect(email.html).toContain('>hwdojo</p>');
      expect(email.html).toContain('<meta name="color-scheme" content="light dark"');
      expect(email.html).toContain('<meta name="supported-color-schemes" content="light dark"');
      expect(email.html).toContain('@media (prefers-color-scheme: dark)');

      // The only remote resource is the hosted logo, 1× and 2×, with empty alt text beside the text wordmark.
      const sources = [...email.html.matchAll(/\b(?:src|srcset|srcSet)="([^"]+)"/g)].flatMap((m) => m[1]!.split(/,\s*/).map((s) => s.split(' ')[0]));
      expect(new Set(sources)).toEqual(new Set([EMAIL_LOGO.x1, EMAIL_LOGO.x2]));
      expect(email.html.match(/<img\b/g)).toHaveLength(1);
      expect(email.html).toMatch(/<img[^>]*alt=""/);

      // No remote fonts, no tracking: no @import, @font-face, url(), or links to font hosts.
      expect(email.html).not.toMatch(/@import|@font-face|url\(|fonts\.googleapis|fonts\.gstatic|<link\b/i);
    });
  }

  it('the dark-mode block covers the page, React Email’s inner table, the card, text and the code panel', () => {
    for (const selector of ['.b>table>tbody>tr>td', '.card{', '.t,', '.m{', '.code{']) expect(DARK_CSS).toContain(selector);
    expect(DARK_CSS).toContain('#000000');
  });
});
