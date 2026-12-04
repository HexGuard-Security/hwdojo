/** The one email interface the platform sends through. Transports are swapped per environment. */
export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** What kind of email this is, e.g. "sign-in-code". Used for the outbox and logs. */
  kind: string;
  /** Defaults to support@hwdojo.com. The contact form sets the sender here. */
  replyTo?: string;
  /** The sender, when not the default no-reply address (Support replies, #163). */
  from?: string;
}

export interface Mailer {
  send(email: Email): Promise<void>;
}

/** The reserved domain for test Accounts. Its mail never leaves the platform. */
export const TEST_EMAIL_DOMAIN = 'test.hwdojo.com';

export const isTestAddress = (address: string) => address.toLowerCase().endsWith(`@${TEST_EMAIL_DOMAIN}`);
