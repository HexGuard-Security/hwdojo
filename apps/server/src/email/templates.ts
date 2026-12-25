import { Body, Container, Head, Heading, Html, Img, Preview, Section, Text } from '@react-email/components';
import { render } from '@react-email/render';
import { type Currency, formatMoney } from '@hwdojo/shared';
import { createElement as h, type ReactNode } from 'react';
import { bodyText, type Inline, parseBody } from '../marketing/body.ts';

/*
 * React Email templates, written with createElement because the server runs TypeScript directly
 * (no JSX transform). One frame for every email: a Paper card on Bone, the HWDOJO mark and
 * wordmark at the top, Ink in dark mode (the brand kit, github.com/HexGuard-Security/hwdojo-brand).
 * Mail clients ignore web fonts, so Archivo and IBM Plex Mono are named for clients that have them
 * and system fonts follow; no remote fonts, no
 * tracking, one hosted logo with empty alt text beside the text wordmark (it reads with images
 * off), and always a plain-text part.
 */

/** The logo is always served by the public site, so it works in every environment's email. */
export const EMAIL_LOGO = { x1: 'https://hwdojo.com/email/logo.png', x2: 'https://hwdojo.com/email/logo@2x.png', size: 20 } as const;

const font = "'Archivo', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const mono = "'IBM Plex Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
// The site's light tokens: Bone, Paper, Ink, Stone, line, the pale Signal panel.
const styles = {
  body: { backgroundColor: '#ede9e1', fontFamily: font, color: '#121212', margin: 0, padding: '32px 12px' },
  container: { backgroundColor: '#f7f5f0', borderRadius: '4px', padding: '28px', maxWidth: '480px', boxShadow: '0 1px 0 #d3ccbf' },
  brand: { margin: '0 0 20px', fontSize: '17px', lineHeight: '20px', fontWeight: 800, letterSpacing: '0.04em', color: '#121212' },
  logo: { display: 'inline-block', verticalAlign: '-4px', marginRight: '8px', border: 0 },
  heading: { fontSize: '22px', lineHeight: '1.25', margin: '0 0 12px', color: '#121212' },
  text: { fontSize: '17px', lineHeight: '1.5', margin: '0 0 12px', color: '#121212' },
  code: { fontSize: '34px', lineHeight: '40px', fontWeight: 700, letterSpacing: '8px', color: '#121212', backgroundColor: '#fbe4d8', borderRadius: '4px', padding: '12px 16px', margin: '8px 0 16px', fontFamily: mono, textAlign: 'center' as const },
  muted: { fontSize: '15px', lineHeight: '1.5', color: '#4d4840', margin: '0' },
};

/**
 * Dark mode for clients that honour it (Apple Mail, iOS Mail and others): Ink around a dark card,
 * like the site. It also overrides the background React Email puts on Body's inner table.
 */
export const DARK_CSS = `:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme: dark){
.b,.b>table,.b>table>tbody>tr>td{background:#121212!important;color:#ede9e1!important}
.card{background:#1c1b19!important;box-shadow:0 1px 0 #34312c!important}
.t,.brand{color:#ede9e1!important}.m{color:#a39c90!important}.code{background:#2a1a12!important;color:#ede9e1!important}
.cta{background:#ff5a1f!important;color:#121212!important}.a{color:#ff5a1f!important}}`;

const brand = () =>
  h(
    Text,
    { style: styles.brand, className: 'brand' },
    h(Img, { src: EMAIL_LOGO.x2, srcSet: `${EMAIL_LOGO.x1} 1x, ${EMAIL_LOGO.x2} 2x`, width: EMAIL_LOGO.size, height: EMAIL_LOGO.size, alt: '', style: styles.logo }),
    'HWDOJO',
  );
const line = (text: string) => h(Text, { style: styles.text, className: 't' }, text);
const muted = (text: string) => h(Text, { style: styles.muted, className: 'm' }, text);
const codeBlock = (code: string) => h(Section, null, h(Text, { style: styles.code, className: 'code' }, code));

/** The one frame: head with the dark-mode block, the preview line, the card with the wordmark, the heading. */
const frame = (p: { preview: string; heading: string; children: ReactNode[] }) =>
  render(
    h(
      Html,
      { lang: 'en' },
      h(Head, null, h('meta', { name: 'color-scheme', content: 'light dark' }), h('meta', { name: 'supported-color-schemes', content: 'light dark' }), h('style', null, DARK_CSS)),
      h(Preview, null, p.preview),
      h(Body, { style: styles.body, className: 'b' }, h(Container, { style: styles.container, className: 'card' }, brand(), h(Heading, { as: 'h1', style: styles.heading, className: 't' }, p.heading), ...p.children)),
    ),
  );

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export async function signInCodeEmail(code: string, minutes: number): Promise<RenderedEmail> {
  const subject = `Your hwdojo sign-in code: ${code}`;
  const html = await frame({
    preview: `Your sign-in code is ${code}`,
    heading: 'Sign in to hwdojo',
    children: [line('Enter this code to finish signing in:'), codeBlock(code), muted(`The code expires in ${minutes} minutes. If you didn’t ask for it, you can ignore this email.`)],
  });
  const text = [
    'Sign in to hwdojo',
    '',
    `Your sign-in code: ${code}`,
    '',
    `The code expires in ${minutes} minutes. If you didn’t ask for it, you can ignore this email.`,
  ].join('\n');
  return { subject, text, html };
}

/**
 * A Purchase was paid. `soldByPaddle` says Paddle is the seller of record, so the invoice comes from Paddle, not
 * from us. That line has to stay true whichever email arrives first: ours can be sent late, on a retry.
 */
export async function purchaseConfirmationEmail(p: { months: number; currency: Currency; amountMinor: number; endsOn: string; soldByPaddle?: boolean }): Promise<RenderedEmail> {
  const subject = 'Your hwdojo Pass is active';
  const paid = formatMoney(p.amountMinor, p.currency);
  const lines = [
    `Thanks for buying a ${p.months}-month Pass (${paid}).`,
    `Your Pass now runs until ${p.endsOn}. Every Paid Lab is open to you until then.`,
    'This Pass doesn’t renew automatically. We’ll remind you before it ends.',
    ...(p.soldByPaddle ? ['Paddle handled this payment and sends your invoice in a separate email.'] : []),
  ];
  const html = await frame({ preview: `Your Pass runs until ${p.endsOn}`, heading: 'Your Pass is active', children: [...lines.map(line), muted('Questions? Reply to this email.')] });
  return { subject, text: ['Your Pass is active', '', ...lines, '', 'Questions? Reply to this email.'].join('\n'), html };
}

/** A contact-form message, forwarded to support@ with Reply-To set to the sender. Text is the sender's own, shown as-is. */
export async function contactForwardEmail(p: { from: string; topic: string; message: string; account: string | null; id: number }): Promise<RenderedEmail> {
  const subject = `Contact (${p.topic}) from ${p.from}`;
  const meta = [`From: ${p.from}`, `Topic: ${p.topic}`, `Account: ${p.account ?? 'not signed in'}`, `Message #${p.id}`];
  const html = await frame({
    preview: p.message.slice(0, 80),
    heading: `Contact form: ${p.topic}`,
    children: [
      ...meta.map(muted),
      h(Section, { style: { marginTop: '16px' } }, h(Text, { style: { ...styles.text, whiteSpace: 'pre-wrap' }, className: 't' }, p.message)),
      muted('Reply to this email to answer the sender.'),
    ],
  });
  return { subject, text: [...meta, '', p.message, '', 'Reply to this email to answer the sender.'].join('\n'), html };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** HW101's own plain frame (hw101.me's emails, ADR 0009): Void page, Ink card, the text wordmark. No remote resources. */
const hw101Frame = (inner: string) => `<!doctype html><html><body style="margin:0;padding:24px;background:#000;color:#ede9e1;font-family:Archivo,Arial,sans-serif">
<div style="max-width:520px;margin:0 auto;background:#121212;border:1px solid #34312c;padding:24px">
<p style="margin:0 0 16px;font-weight:800;letter-spacing:.04em">HW<span style="color:#dcff24">101</span></p>
${inner}
</div></body></html>`;

/** A sign-in code for hw101.me (plan 2), sent from HW101's own address. */
export async function hw101SignInCodeEmail(code: string, minutes: number): Promise<RenderedEmail> {
  const subject = `Your HW101 sign-in code: ${code}`;
  const expiry = `The code expires in ${minutes} minutes. If you didn’t ask for it, you can ignore this email.`;
  const html = hw101Frame(`<h1 style="font-size:20px;margin:0 0 12px">Sign in to HW101</h1>
<p style="margin:0 0 12px;font-size:16px;line-height:1.5">Enter this code to finish signing in:</p>
<p style="margin:0 0 16px;font-family:'IBM Plex Mono',Menlo,monospace;font-size:28px;letter-spacing:.2em;font-weight:700">${esc(code)}</p>
<p style="margin:0;color:#a39c90;font-size:14px">${expiry}</p>`);
  return { subject, text: ['Sign in to HW101', '', `Your sign-in code: ${code}`, '', expiry].join('\n'), html };
}

/** Someone replied in a thread the Member posted in (plan 3b). Never the reply's text: a Moderator may hide it a minute later. */
export async function forumReplyEmail(p: { handle: string; title: string; url: string; offUrl: string; settingsUrl: string }): Promise<RenderedEmail> {
  const subject = `@${p.handle} replied in “${p.title}”`;
  const why = 'You get this because you posted in this thread: at most one email an hour about each thread.';
  const html = hw101Frame(`<h1 style="font-size:20px;margin:0 0 12px">New reply</h1>
<p style="margin:0 0 16px;font-size:16px;line-height:1.5"><strong>@${esc(p.handle)}</strong> replied in “${esc(p.title)}”.</p>
<p style="margin:0 0 20px"><a href="${esc(p.url)}" style="color:#dcff24;font-size:16px;font-weight:700">Read the reply</a></p>
<p style="margin:0;color:#a39c90;font-size:14px;line-height:1.5">${why} <a href="${esc(p.offUrl)}" style="color:#a39c90">Turn off emails about replies</a> or see <a href="${esc(p.settingsUrl)}" style="color:#a39c90">your settings</a>.</p>`);
  return { subject, text: [`@${p.handle} replied in “${p.title}”.`, '', `Read the reply: ${p.url}`, '', why, `Turn off emails about replies: ${p.offUrl}`].join('\n'), html };
}

/** The week's new forum threads, for Members who turned the digest on (plan 3b): titles and links only. */
export async function forumDigestEmail(p: { threads: { title: string; url: string; category: string; replies: number }[]; forumUrl: string; offUrl: string; settingsUrl: string }): Promise<RenderedEmail> {
  const replies = (n: number) => (n === 1 ? '1 reply' : `${n} replies`);
  const n = p.threads.length;
  const subject = `New on the HW101 forum: ${n === 1 ? '1 thread' : `${n} threads`} this week`;
  const why = 'You get this every Monday because you turned it on.';
  const html = hw101Frame(`<h1 style="font-size:20px;margin:0 0 16px">New on the forum this week</h1>
${p.threads
  .map(
    (t) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.4"><a href="${esc(t.url)}" style="color:#ede9e1;font-weight:700">${esc(t.title)}</a><br><span style="color:#a39c90;font-size:14px">${esc(t.category)} · ${replies(t.replies)}</span></p>`,
  )
  .join('\n')}
<p style="margin:20px 0"><a href="${esc(p.forumUrl)}" style="color:#dcff24;font-size:16px;font-weight:700">Open the forum</a></p>
<p style="margin:0;color:#a39c90;font-size:14px;line-height:1.5">${why} <a href="${esc(p.offUrl)}" style="color:#a39c90">Turn it off</a> or see <a href="${esc(p.settingsUrl)}" style="color:#a39c90">your settings</a>.</p>`);
  const text = ['New on the forum this week', '', ...p.threads.flatMap((t) => [t.title, `${t.category} · ${replies(t.replies)}`, t.url, '']), `The forum: ${p.forumUrl}`, '', why, `Turn it off: ${p.offUrl}`].join('\n');
  return { subject, text, html };
}

/**
 * An "Invite HW101 to your event" message, forwarded to hello@hw101.me. HW101's own plain frame,
 * not HWDOJO's: this inbox belongs to the community. The organiser's text is shown as-is.
 */
export async function inviteForwardEmail(p: { from: string; name: string; event: string; when: string; where: string; message: string; id: number }): Promise<RenderedEmail> {
  const subject = `HW101 invite: ${p.event}`;
  const meta = [`From: ${p.name} <${p.from}>`, `Event: ${p.event}`, `When: ${p.when || 'not given'}`, `Where: ${p.where || 'not given'}`, `Message #${p.id}`];
  const footer = 'Reply to this email to answer the organiser.';
  const html = hw101Frame(`<h1 style="font-size:20px;margin:0 0 12px">Invite to ${esc(p.event)}</h1>
${meta.map((m) => `<p style="margin:0 0 4px;color:#a39c90;font-size:14px">${esc(m)}</p>`).join('')}
<p style="margin:16px 0;white-space:pre-wrap;font-size:16px;line-height:1.5">${esc(p.message)}</p>
<p style="margin:0;color:#a39c90;font-size:14px">${footer}</p>`);
  return { subject, text: [...meta, '', p.message, '', footer].join('\n'), html };
}

/** Simple one-message email: heading, lines, a muted footer. */
async function notice(p: { subject: string; heading: string; preview: string; lines: string[]; footer: string }): Promise<RenderedEmail> {
  const html = await frame({ preview: p.preview, heading: p.heading, children: [...p.lines.map(line), muted(p.footer)] });
  return { subject: p.subject, text: [p.heading, '', ...p.lines, '', p.footer].join('\n'), html };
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

/** Support turned off two-step sign-in (the Learner lost their authenticator and backup codes). */
export function twoStepResetEmail(): Promise<RenderedEmail> {
  return notice({
    subject: 'Two-step sign-in was turned off on your hwdojo Account',
    heading: 'Two-step sign-in is off',
    preview: 'hwdojo support turned off two-step sign-in, as you asked',
    lines: [
      'As you asked, hwdojo support turned off two-step sign-in on your Account, and its backup codes no longer work. You can sign in with your email code, Google or GitHub as before.',
      'To protect your Account again, set up two-step sign-in in your Account settings: it takes a minute with an authenticator app.',
    ],
    footer: 'If you didn’t ask for this, reply to this email straight away.',
  });
}

/** A code to confirm a new email address, sent to that new address. */
export async function emailChangeCodeEmail(p: { code: string; minutes: number; email: string }): Promise<RenderedEmail> {
  const subject = `Confirm your new hwdojo email address: ${p.code}`;
  const html = await frame({
    preview: `Your confirmation code is ${p.code}`,
    heading: 'Confirm your new email address',
    children: [
      line(`Enter this code in your hwdojo Account settings to use ${p.email} from now on:`),
      codeBlock(p.code),
      muted(`The code expires in ${p.minutes} minutes. If you didn’t ask for this, you can ignore this email: nothing changes.`),
    ],
  });
  const text = [
    'Confirm your new email address',
    '',
    `Enter this code in your hwdojo Account settings to use ${p.email} from now on:`,
    '',
    p.code,
    '',
    `The code expires in ${p.minutes} minutes. If you didn’t ask for this, you can ignore this email: nothing changes.`,
  ].join('\n');
  return { subject, text, html };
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

/** Ask for review (#151): an Editor wants a second opinion on unpublished changes. Sent to Reviewers and Admins. */
export function reviewAskedEmail(p: { title: string; by: string; url: string; message: string | null }): Promise<RenderedEmail> {
  return notice({
    subject: `Review asked: ${p.title}`,
    heading: 'Review asked',
    preview: `${p.by} asked for a review of “${p.title}”`,
    lines: [
      `${p.by} asked for a review of “${p.title}”.`,
      ...(p.message ? [`Their note: ${p.message}`] : []),
      `Read it and leave comments in the editor: ${p.url}`,
      'Asking for review doesn’t stop it being published.',
    ],
    footer: 'You get this because you’re a Reviewer or Admin on hwdojo.',
  });
}

/** A Support reply (#163): the Admin's answer, then the message it answers, quoted. Replies go back to support@. */
export async function supportReplyEmail(p: { body: string; original: string; sentAt: string; topic: string }): Promise<RenderedEmail> {
  const subject = `Re: your message to hwdojo (${p.topic})`;
  const quoted = p.original.split('\n').map((l) => `> ${l}`).join('\n');
  const html = await frame({
    preview: p.body.slice(0, 80),
    heading: 'A reply from hwdojo support',
    children: [
      h(Section, null, h(Text, { style: { ...styles.text, whiteSpace: 'pre-wrap' }, className: 't' }, p.body)),
      muted(`You wrote on ${p.sentAt}:`),
      h(Section, null, h(Text, { style: { ...styles.muted, whiteSpace: 'pre-wrap', borderLeft: '3px solid #d3ccbf', paddingLeft: '12px' }, className: 'm' }, p.original)),
      muted('Reply to this email to answer.'),
    ],
  });
  return { subject, text: ['A reply from hwdojo support', '', p.body, '', `You wrote on ${p.sentAt}:`, quoted, '', 'Reply to this email to answer.'].join('\n'), html };
}

/**
 * A Campaign (#170, #171): product news and new Labs, in the one frame. The body is the editor's
 * email-safe blocks (marketing/body.ts); the footer always carries why it came, the seller's address
 * and a visible Unsubscribe link. No tracking pixel; only hwdojo links carry the Campaign tag.
 */
export async function campaignEmail(p: { subject: string; preview: string; body: string; tag?: string; unsubscribeUrl: string; address: string }): Promise<RenderedEmail> {
  const blocks = parseBody(p.body, p.tag ?? 'campaign');
  const why = 'You get this because you said yes to product news and new Labs from hwdojo.';
  const parts = (list: Inline[]) =>
    list.map((x, i) => {
      const style = { fontWeight: x.bold ? 700 : undefined, fontStyle: x.italic ? 'italic' : undefined };
      return x.href ? h('a', { key: i, href: x.href, className: 'a', style: { ...style, color: '#a3360b' } }, x.text) : x.bold || x.italic ? h('span', { key: i, style }, x.text) : x.text;
    });
  const nodes: ReactNode[] = blocks.map((b, i) => {
    if (b.kind === 'heading') return h(Heading, { key: i, as: 'h2', style: { ...styles.heading, fontSize: '19px', margin: '20px 0 8px' }, className: 't' }, ...parts(b.parts));
    if (b.kind === 'list') return h(b.ordered ? 'ol' : 'ul', { key: i, style: { ...styles.text, paddingLeft: '22px' }, className: 't' }, ...b.items.map((it, j) => h('li', { key: j, style: { margin: '0 0 4px' } }, ...parts(it))));
    if (b.kind === 'button')
      return h(Section, { key: i, style: { margin: '8px 0 16px' } }, h('a', { href: b.href, className: 'cta', style: { display: 'inline-block', backgroundColor: '#a3360b', color: '#f7f5f0', fontWeight: 700, fontSize: '17px', lineHeight: '24px', padding: '12px 20px', borderRadius: '4px', textDecoration: 'none' } }, b.text));
    return h(Text, { key: i, style: styles.text, className: 't' }, ...parts(b.parts));
  });
  const first = blocks.find((b) => b.kind === 'paragraph');
  const html = await frame({
    preview: p.preview || (first && first.kind === 'paragraph' ? first.parts.map((x) => x.text).join('').slice(0, 90) : '') || p.subject,
    heading: p.subject,
    children: [
      ...nodes,
      h(Section, { style: { borderTop: '1px solid #d3ccbf', marginTop: '20px', paddingTop: '12px' } }, muted(why), muted(p.address), h(Text, { style: styles.muted, className: 'm' }, h('a', { href: p.unsubscribeUrl, className: 'm', style: { color: '#4d4840' } }, 'Unsubscribe'))),
    ],
  });
  return { subject: p.subject, text: [p.subject, '', bodyText(blocks), '', '--', why, p.address, `Unsubscribe: ${p.unsubscribeUrl}`].join('\n'), html };
}
