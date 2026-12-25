/** A file sent with an email. */
export interface EmailAttachment {
  /** The name the recipient sees: a plain file name, never a path. */
  filename: string;
  /** E.g. "application/pdf". */
  contentType: string;
  content: Uint8Array;
}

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
  /** Extra headers: Campaigns carry List-Unsubscribe and List-Unsubscribe-Post (#170). */
  headers?: Record<string, string>;
  /** Sent at most once per key, even when retried (Resend keeps keys for 24 hours; #170). */
  idempotencyKey?: string;
  /** Files to send with it. No email carries one yet. */
  attachments?: EmailAttachment[];
}

/** What happened to a send: the provider's email id when it went out, or why it didn't. */
export interface SendResult {
  id?: string;
  outcome?: 'sent' | 'suppressed' | 'dropped';
}

export interface Mailer {
  send(email: Email): Promise<SendResult | void>;
}

/** The reserved domain for test Accounts. Its mail never leaves the platform. */
export const TEST_EMAIL_DOMAIN = 'test.hwdojo.com';

export const isTestAddress = (address: string) => address.toLowerCase().endsWith(`@${TEST_EMAIL_DOMAIN}`);
