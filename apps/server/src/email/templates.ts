import { Body, Container, Head, Heading, Html, Preview, Section, Text } from '@react-email/components';
import { render } from '@react-email/render';
import { type Currency, formatMoney } from '@hwdojo/shared';
import { createElement as h } from 'react';

/*
 * React Email templates, written with createElement because the server runs
 * TypeScript directly (no JSX transform). Quiet HTML: system font, indigo accent,
 * no images, no tracking, plus a plain-text part.
 */

const font = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const styles = {
  body: { backgroundColor: '#f5f6f8', fontFamily: font, color: '#1c1e22', margin: 0, padding: '24px 0' },
  container: { backgroundColor: '#ffffff', border: '1px solid #dadde3', borderRadius: '12px', padding: '24px', maxWidth: '480px' },
  heading: { fontSize: '20px', margin: '0 0 12px' },
  text: { fontSize: '15px', lineHeight: '1.5', margin: '0 0 12px' },
  code: { fontSize: '32px', fontWeight: 700, letterSpacing: '6px', color: '#2f55d4', margin: '8px 0 16px', fontFamily: 'ui-monospace, Menlo, monospace' },
  muted: { fontSize: '13px', lineHeight: '1.5', color: '#5e6470', margin: '0' },
};

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export async function signInCodeEmail(code: string, minutes: number): Promise<RenderedEmail> {
  const subject = `Your hwdojo sign-in code: ${code}`;
  const doc = h(
    Html,
    { lang: 'en' },
    h(Head),
    h(Preview, null, `Your sign-in code is ${code}`),
    h(
      Body,
      { style: styles.body },
      h(
        Container,
        { style: styles.container },
        h(Heading, { as: 'h1', style: styles.heading }, 'Sign in to hwdojo'),
        h(Text, { style: styles.text }, 'Enter this code to finish signing in:'),
        h(Section, null, h(Text, { style: styles.code }, code)),
        h(Text, { style: styles.muted }, `The code expires in ${minutes} minutes. If you didn’t ask for it, you can ignore this email.`),
      ),
    ),
  );
  const html = await render(doc);
  const text = [
    'Sign in to hwdojo',
    '',
    `Your sign-in code: ${code}`,
    '',
    `The code expires in ${minutes} minutes. If you didn’t ask for it, you can ignore this email.`,
  ].join('\n');
  return { subject, text, html };
}

export async function purchaseConfirmationEmail(p: { months: number; currency: Currency; amountMinor: number; endsOn: string }): Promise<RenderedEmail> {
  const subject = 'Your hwdojo Pass is active';
  const paid = formatMoney(p.amountMinor, p.currency);
  const lines = [
    `Thanks for buying a ${p.months}-month Pass (${paid}).`,
    `Your Pass now runs until ${p.endsOn}. Every Paid Lab is open to you until then.`,
    'This Pass doesn’t renew automatically. We’ll remind you before it ends.',
  ];
  const doc = h(
    Html,
    { lang: 'en' },
    h(Head),
    h(Preview, null, `Your Pass runs until ${p.endsOn}`),
    h(
      Body,
      { style: styles.body },
      h(
        Container,
        { style: styles.container },
        h(Heading, { as: 'h1', style: styles.heading }, 'Your Pass is active'),
        ...lines.map((l) => h(Text, { style: styles.text }, l)),
        h(Text, { style: styles.muted }, 'Questions? Reply to this email.'),
      ),
    ),
  );
  return { subject, text: ['Your Pass is active', '', ...lines, '', 'Questions? Reply to this email.'].join('\n'), html: await render(doc) };
}
