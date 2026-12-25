import { describe, expect, it } from 'vitest';
import { EMAIL_PREVIEWS } from './previews.ts';
import { DARK_CSS, EMAIL_LOGO, hw101SignInCodeEmail, inviteForwardEmail, purchaseConfirmationEmail } from './templates.ts';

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
      expect(email.html).toContain('>HWDOJO</p>');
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
    expect(DARK_CSS).toContain('#121212');
  });
});

describe('the purchase confirmation', () => {
  const purchase = { months: 3, currency: 'USD' as const, amountMinor: 1_900, endsOn: '1 March 2027' };
  const sentence = 'Paddle handled this payment and sends your invoice in a separate email.';

  it('says once, in both parts, that Paddle sends the invoice for a Paddle Purchase', async () => {
    const email = await purchaseConfirmationEmail({ ...purchase, soldByPaddle: true });
    for (const part of [email.text, email.html]) expect(part.split(sentence)).toHaveLength(2);
  });

  it.each(['USD', 'INR'] as const)('says nothing about Paddle, an invoice or a Receipt for any other %s Purchase', async (currency) => {
    const email = await purchaseConfirmationEmail({ ...purchase, currency });
    expect(await purchaseConfirmationEmail({ ...purchase, currency, soldByPaddle: false })).toEqual(email);
    for (const part of [email.text, email.html]) expect(part).not.toMatch(/paddle|invoice|receipt/i);
  });
});

// hw101.me's "Invite HW101" forward (ADR 0009): HW101's own plain frame, never HWDOJO's.
describe('the HW101 invite email', () => {
  const invite = () =>
    inviteForwardEmail({ from: 'riya@example.org', name: 'Riya <script>', event: 'NullCon & friends', when: 'March 2027', where: '', message: 'Two days,\n<b>60 people</b>.', id: 7 });

  it('is stable', async () => {
    const email = await invite();
    expect(email.subject).toMatchSnapshot('subject');
    expect(email.text).toMatchSnapshot('text');
    expect(email.html).toMatchSnapshot('html');
  });

  it('names the event, escapes what the organiser wrote, and carries nothing of HWDOJO or anyone else', async () => {
    const email = await invite();
    expect(email.subject).toBe('HW101 invite: NullCon & friends');
    expect(email.text).toContain('Where: not given');
    expect(email.html).toContain('Riya &lt;script&gt;');
    expect(email.html).toContain('&lt;b&gt;60 people&lt;/b&gt;');
    expect(email.html).not.toContain('<script');
    expect(email.html.toLowerCase()).not.toContain('hwdojo');
    expect(email.html).not.toMatch(/\b(src|href)="https?:/);
  });
});

// hw101.me's sign-in code (plan 2): the same plain HW101 frame as the invite forward.
describe('the HW101 sign-in code email', () => {
  it('is stable', async () => {
    const email = await hw101SignInCodeEmail('482913', 10);
    expect(email.subject).toMatchSnapshot('subject');
    expect(email.text).toMatchSnapshot('text');
    expect(email.html).toMatchSnapshot('html');
  });

  it('gives the code and its expiry, and carries nothing of HWDOJO or any remote resource', async () => {
    const email = await hw101SignInCodeEmail('482913', 10);
    expect(email.subject).toBe('Your HW101 sign-in code: 482913');
    expect(email.text).toContain('482913');
    expect(email.text).toContain('10 minutes');
    expect(email.html).toContain('482913');
    expect(email.html).toContain('HW<span style="color:#dcff24">101</span>');
    expect(email.html.toLowerCase()).not.toContain('hwdojo');
    expect(email.html).not.toMatch(/\b(src|href)="https?:/);
  });

  it('escapes what it is given', async () => {
    const email = await hw101SignInCodeEmail('<b>1</b>', 10);
    expect(email.html).not.toContain('<b>1</b>');
    expect(email.html).toContain('&lt;b&gt;1&lt;/b&gt;');
  });
});
