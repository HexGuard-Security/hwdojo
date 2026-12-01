import { describe, expect, it } from 'vitest';
import { EMAIL_PREVIEWS } from './previews.ts';

// Every template's subject, plain-text part and HTML part, as sent. Review snapshot diffs like copy changes.
describe('email templates', () => {
  for (const [name, render] of Object.entries(EMAIL_PREVIEWS)) {
    it(name, async () => {
      const email = await render();
      expect(email.subject).toMatchSnapshot('subject');
      expect(email.text).toMatchSnapshot('text');
      expect(email.html).toMatchSnapshot('html');
      // Quiet emails: no images, no tracking pixels, no remote resources.
      expect(email.html).not.toMatch(/<img|\bsrc=|url\(/i);
    });
  }
});
