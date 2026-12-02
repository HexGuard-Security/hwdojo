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

/** A contact-form message, forwarded to support@ with Reply-To set to the sender. Text is the sender's own, shown as-is. */
export async function contactForwardEmail(p: { from: string; topic: string; message: string; account: string | null; id: number }): Promise<RenderedEmail> {
  const subject = `Contact (${p.topic}) from ${p.from}`;
  const meta = [`From: ${p.from}`, `Topic: ${p.topic}`, `Account: ${p.account ?? 'not signed in'}`, `Message #${p.id}`];
  const doc = h(
    Html,
    { lang: 'en' },
    h(Head),
    h(Preview, null, p.message.slice(0, 80)),
    h(
      Body,
      { style: styles.body },
      h(
        Container,
        { style: styles.container },
        h(Heading, { as: 'h1', style: styles.heading }, `Contact form: ${p.topic}`),
        ...meta.map((l) => h(Text, { style: styles.muted }, l)),
        h(Section, { style: { marginTop: '16px' } }, h(Text, { style: { ...styles.text, whiteSpace: 'pre-wrap' } }, p.message)),
        h(Text, { style: styles.muted }, 'Reply to this email to answer the sender.'),
      ),
    ),
  );
  return { subject, text: [...meta, '', p.message, '', 'Reply to this email to answer the sender.'].join('\n'), html: await render(doc) };
}

/** Simple one-message email: heading, lines, a muted footer. */
async function notice(p: { subject: string; heading: string; preview: string; lines: string[]; footer: string }): Promise<RenderedEmail> {
  const doc = h(
    Html,
    { lang: 'en' },
    h(Head),
    h(Preview, null, p.preview),
    h(
      Body,
      { style: styles.body },
      h(
        Container,
        { style: styles.container },
        h(Heading, { as: 'h1', style: styles.heading }, p.heading),
        ...p.lines.map((l) => h(Text, { style: styles.text }, l)),
        h(Text, { style: styles.muted }, p.footer),
      ),
    ),
  );
  return { subject: p.subject, text: [p.heading, '', ...p.lines, '', p.footer].join('\n'), html: await render(doc) };
}

const duration = (months: number, days: number) =>
  [months ? `${months} month${months === 1 ? '' : 's'}` : '', days ? `${days} day${days === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');

/** An Admin added Pass time to the Account. */
export function passGrantedEmail(p: { months: number; days: number; endsOn: string }): Promise<RenderedEmail> {
  return notice({
    subject: 'Pass time added to your hwdojo Account',
    heading: 'Pass time added',
    preview: `Your Pass now runs until ${p.endsOn}`,
    lines: [`We’ve added ${duration(p.months, p.days)} of Pass time to your Account.`, `Your Pass now runs until ${p.endsOn}. Every Paid Lab is open to you until then.`],
    footer: 'Questions? Reply to this email.',
  });
}

/** An Admin removed Pass time an earlier Grant gave. */
export function passRevokedEmail(p: { months: number; days: number; endsOn: string | null }): Promise<RenderedEmail> {
  return notice({
    subject: 'Pass time removed from your hwdojo Account',
    heading: 'Pass time removed',
    preview: p.endsOn ? `Your Pass now runs until ${p.endsOn}` : 'You no longer have an active Pass',
    lines: [
      `We’ve removed ${duration(p.months, p.days)} of Pass time that was added to your Account.`,
      p.endsOn ? `Your Pass now runs until ${p.endsOn}.` : 'You no longer have an active Pass. Your Progress and completed Labs are kept.',
    ],
    footer: 'If you think this is a mistake, reply to this email.',
  });
}

/** A code to confirm a new email address, sent to that new address. */
export async function emailChangeCodeEmail(p: { code: string; minutes: number; email: string }): Promise<RenderedEmail> {
  const subject = `Confirm your new hwdojo email address: ${p.code}`;
  const doc = h(
    Html,
    { lang: 'en' },
    h(Head),
    h(Preview, null, `Your confirmation code is ${p.code}`),
    h(
      Body,
      { style: styles.body },
      h(
        Container,
        { style: styles.container },
        h(Heading, { as: 'h1', style: styles.heading }, 'Confirm your new email address'),
        h(Text, { style: styles.text }, `Enter this code in your hwdojo Account settings to use ${p.email} from now on:`),
        h(Section, null, h(Text, { style: styles.code }, p.code)),
        h(Text, { style: styles.muted }, `The code expires in ${p.minutes} minutes. If you didn’t ask for this, you can ignore this email: nothing changes.`),
      ),
    ),
  );
  const text = [
    'Confirm your new email address',
    '',
    `Enter this code in your hwdojo Account settings to use ${p.email} from now on:`,
    '',
    p.code,
    '',
    `The code expires in ${p.minutes} minutes. If you didn’t ask for this, you can ignore this email: nothing changes.`,
  ].join('\n');
  return { subject, text, html: await render(doc) };
}

/** Sent to the old address once the change is done, so a takeover can't happen silently. */
export function emailChangedEmail(p: { newEmail: string }): Promise<RenderedEmail> {
  return notice({
    subject: 'Your hwdojo email address was changed',
    heading: 'Your email address was changed',
    preview: `Your Account now uses ${p.newEmail}`,
    lines: [`Your hwdojo Account now uses ${p.newEmail}. Sign-in codes and other email go there from now on.`, 'If you didn’t make this change, reply to this email straight away and we’ll help you get your Account back.'],
    footer: 'This is the last email this address will get about this Account.',
  });
}

/** Sent after an Account is deleted. */
export function accountDeletedEmail(): Promise<RenderedEmail> {
  return notice({
    subject: 'Your hwdojo Account has been deleted',
    heading: 'Your Account has been deleted',
    preview: 'Your Account and learning data are gone',
    lines: [
      'Your hwdojo Account and its learning data (Progress, Checkpoint answers, Lab Steps and Flag submissions) have been deleted.',
      'Payment records we must keep by law are kept without your name or email address.',
      'You’re welcome back any time: signing in again starts a new Account.',
    ],
    footer: 'Questions? Reply to this email.',
  });
}

/** Pass-expiry reminder, a few days ahead (normally 7). */
export function passEndingSoonEmail(p: { endsOn: string; daysLeft: number; accountUrl: string; pricingUrl: string }): Promise<RenderedEmail> {
  const when = p.daysLeft === 1 ? 'tomorrow' : `in ${p.daysLeft} days`;
  return notice({
    subject: `Your hwdojo Pass ends ${when}`,
    heading: `Your Pass ends ${when}`,
    preview: `Your Pass ends on ${p.endsOn}`,
    lines: [
      `Your Pass ends on ${p.endsOn}. Until then, every Paid Lab is open to you.`,
      `To keep going after that, buy another Pass: it starts when this one ends, so you lose nothing by buying early. ${p.pricingUrl}`,
    ],
    footer: `You get this because Pass reminders are on. Turn them off in your Account settings: ${p.accountUrl}`,
  });
}

/** Pass-expiry reminder on the day the Pass ends. */
export function passEndsTodayEmail(p: { endsOn: string; accountUrl: string; pricingUrl: string }): Promise<RenderedEmail> {
  return notice({
    subject: 'Your hwdojo Pass ends today',
    heading: 'Your Pass ends today',
    preview: `Your Pass ends today, ${p.endsOn}`,
    lines: [
      `Your Pass ends today, ${p.endsOn}. After that, Paid Labs need a new Pass; free Labs, Lessons and your Progress stay as they are.`,
      `See Pass options: ${p.pricingUrl}`,
    ],
    footer: `You get this because Pass reminders are on. Turn them off in your Account settings: ${p.accountUrl}`,
  });
}

/** The 30-day notice of a material change to a policy (a legal notice, so every Account gets it). */
export function legalChangeEmail(p: { policy: string; effective: string; summary: string; url: string }): Promise<RenderedEmail> {
  return notice({
    subject: `We're updating the hwdojo ${p.policy}`,
    heading: `Changes to our ${p.policy}`,
    preview: `New ${p.policy} from ${p.effective}`,
    lines: [
      `On ${p.effective}, a new version of our ${p.policy} takes effect.`,
      `What changes: ${p.summary}`,
      `Read the new version: ${p.url}`,
      'If you keep using hwdojo after that date, the new version applies. If you don’t agree, you can download your data and delete your Account from your Account page before then.',
    ],
    footer: 'This is a legal notice, sent to every Account.',
  });
}
