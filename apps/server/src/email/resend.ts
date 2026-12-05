import { Resend } from 'resend';
import type { Email, Mailer } from './mailer.ts';

export const FROM = 'hwdojo <no-reply@mail.hwdojo.com>';
export const REPLY_TO = 'support@hwdojo.com';

/** Sends through Resend. Open and click tracking stay off (they are off by default and never enabled here). */
export function resendMailer(apiKey: string, defaultFrom = FROM): Mailer {
  const resend = new Resend(apiKey);
  return {
    async send(email: Email) {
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
        },
        email.idempotencyKey ? { idempotencyKey: email.idempotencyKey } : undefined,
      );
      if (error) throw new Error(`Resend refused ${email.kind} email: ${error.name}: ${error.message}`);
      return { id: data?.id, outcome: 'sent' };
    },
  };
}
