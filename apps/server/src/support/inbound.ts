import { createHmac, timingSafeEqual } from 'node:crypto';
import { toPlainText } from '@react-email/render';
import { Resend } from 'resend';

/**
 * Answers to Support replies. Each conversation has its own reply address on mail.hwdojo.com,
 * signed so nobody can guess another one. Resend receives the mail, and the webhook in
 * email/deliverability.ts hands it to Support. Off until RESEND_RECEIVING_API_KEY is set.
 */
const DOMAIN = 'mail.hwdojo.com';
/** The longest answer kept. The rest stays in Resend for 30 days. */
export const ANSWER_LIMIT = 20_000;

export interface ReceivedEmail {
  from: string;
  text: string | null;
  html: string | null;
  headers: Record<string, string> | null;
  attachments: { filename: string | null }[];
}
export type FetchReceived = (id: string) => Promise<ReceivedEmail>;

export function replyAddresses(secret: string) {
  const sign = (id: number) => createHmac('sha256', secret).update(`support-reply:${id}`).digest('hex').slice(0, 24);
  return {
    of: (id: number) => `reply+${id}.${sign(id)}@${DOMAIN}`,
    /** The conversation these addresses belong to, or null when none is ours. */
    find(addresses: string[]): number | null {
      for (const address of addresses) {
        const m = /(?:^|<|\s)reply\+(\d{1,15})\.([0-9a-f]{24})@mail\.hwdojo\.com(?:$|>|\s)/i.exec(address);
        if (m && timingSafeEqual(Buffer.from(m[2]!.toLowerCase()), Buffer.from(sign(Number(m[1]))))) return Number(m[1]);
      }
      return null;
    },
  };
}
export type ReplyAddresses = ReturnType<typeof replyAddresses>;

/** Reads a received email's text. Needs a key with full access: a sending key can't read mail. */
export function resendReceived(apiKey: string): FetchReceived {
  const resend = new Resend(apiKey);
  return async (id) => {
    const { data, error } = await resend.emails.receiving.get(id);
    if (error || !data) throw new Error(`Resend did not return a received email: ${error?.name ?? 'empty'}`);
    return { from: data.from, text: data.text, html: data.html, headers: data.headers, attachments: data.attachments ?? [] };
  };
}

/** Our own message quoted under an answer, only when nothing but the quote follows it. */
function withoutQuote(text: string): string {
  const lines = text.split('\n');
  let end = lines.length;
  while (end > 0 && /^\s*(>.*)?$/.test(lines[end - 1]!)) end--;
  if (end === lines.length || !lines.slice(end).some((l) => l.trim().startsWith('>'))) return text;
  // The line that introduces it, which mail apps may wrap over two or three.
  for (let n = 1; n <= 3 && n <= end; n++) {
    const intro = lines.slice(end - n, end).join(' ').trim();
    if (/^(on|am|le|el|il|em|op)\b.{8,}:$/i.test(intro) && intro.includes('@')) return lines.slice(0, end - n).join('\n');
  }
  return lines.slice(0, end).join('\n');
}

export function answerText(email: ReceivedEmail): string {
  const raw = (email.text?.trim() ? email.text : email.html ? toPlainText(email.html) : '').replaceAll('\0', '').replaceAll('\r\n', '\n');
  const text = withoutQuote(raw).trim() || raw.trim() || '(No text)';
  const files = email.attachments.map((a) => a.filename?.replaceAll('\0', '').slice(0, 100) || 'unnamed');
  return text.slice(0, ANSWER_LIMIT) + (text.length > ANSWER_LIMIT ? '\n\n[Cut short]' : '') + (files.length ? `\n\n[Attached, not kept here: ${files.slice(0, 10).join(', ')}]` : '');
}

/** An out-of-office note or another machine's answer: kept, but nobody has to act on it. */
export function isAutomatic(headers: ReceivedEmail['headers']): boolean {
  const h = Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v).trim().toLowerCase()]));
  return (h['auto-submitted'] ?? 'no') !== 'no' || 'x-autoreply' in h || ['bulk', 'auto_reply', 'junk'].includes(h.precedence ?? '');
}

export const bareAddress = (from: string) => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase();
