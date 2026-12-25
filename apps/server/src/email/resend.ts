import { Resend } from 'resend';
import type { Email, Mailer } from './mailer.ts';

export const FROM = 'hwdojo <no-reply@mail.hwdojo.com>';
export const REPLY_TO = 'support@hwdojo.com';

/** Refuses a file that is empty or badly named. The error never repeats the filename, the contents or the recipient. */
function checkAttachments({ kind, attachments = [] }: Email) {
  for (const [i, { filename, content }] of attachments.entries()) {
    const refuse = (why: string) => new Error(`Refused ${kind} email: attachment ${i + 1} ${why}`);
    if (content.byteLength === 0) throw refuse('is empty');
    if (!filename.trim()) throw refuse('has no filename');
    if (/[/\\\p{Cc}]/u.test(filename)) throw refuse('has a path separator or control character in its filename');
  }
}

/** Sends through Resend. Open and click tracking stay off (they are off by default and never enabled here). */
export function resendMailer(apiKey: string, defaultFrom = FROM): Mailer {
  const resend = new Resend(apiKey);
  return {
    async send(email: Email) {
      checkAttachments(email);
      const { data, error } = await resend.emails.send(
        {
        from: email.from ?? defaultFrom,
        replyTo: email.replyTo ?? REPLY_TO,
        to: email.to,
        subject: email.subject,
        text: email.text,
        html: email.html,
        tags: [{ name: 'kind', value: email.kind }],
        ...(email.headers ? { headers: email.headers } : {}),
        // The resend package turns the bytes into base64 itself.
        ...(email.attachments?.length ? { attachments: email.attachments.map(({ filename, contentType, content }) => ({ filename, contentType, content })) } : {}),
        },
        email.idempotencyKey ? { idempotencyKey: email.idempotencyKey } : undefined,
      );
      if (error) throw new Error(`Resend refused ${email.kind} email: ${error.name}: ${error.message}`);
      return { id: data?.id, outcome: 'sent' };
    },
  };
}
