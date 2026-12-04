import { type Email, type Mailer, isTestAddress } from './mailer.ts';

/**
 * Staging: only the allowlist gets real mail (with a [staging] subject prefix),
 * test-domain addresses go to the sink, and everything else is dropped silently.
 */
export function stagingMailer(real: Mailer, sink: Mailer, allowlist: string[]): Mailer {
  const allowed = new Set(allowlist.map((a) => a.toLowerCase()));
  return {
    async send(email: Email) {
      if (isTestAddress(email.to)) return sink.send(email);
      if (!allowed.has(email.to.toLowerCase())) return { outcome: 'dropped' };
      return real.send({ ...email, subject: `[staging] ${email.subject}` });
    },
  };
}
