import { createHmac, timingSafeEqual } from 'node:crypto';

/** The emails a Member can turn off: about replies in their threads, and the weekly digest (plan 3b). */
export type EmailKind = 'replies' | 'digest';
const isKind = (v: string | undefined): v is EmailKind => v === 'replies' || v === 'digest';

/** The signed links in HW101's emails that turn that kind of email off, without signing in. */
export class EmailLinks {
  private readonly key: Buffer;
  private readonly origin: string;
  /** hw101.me's origin, and the auth secret the links' own key comes from. */
  constructor(secret: string, origin: string) {
    this.key = createHmac('sha256', secret).update('hw101-unsubscribe-v1').digest();
    this.origin = origin;
  }

  private signature(userId: string, kind: EmailKind): string {
    return createHmac('sha256', this.key).update(`${kind}:${userId}`).digest('base64url').slice(0, 32);
  }

  query(userId: string, kind: EmailKind): string {
    return new URLSearchParams({ u: userId, k: kind, s: this.signature(userId, kind) }).toString();
  }

  /** The Account and kind a link is for, if its signature is right. */
  verify(u: string | undefined, k: string | undefined, s: string | undefined): { userId: string; kind: EmailKind } | null {
    if (!u || !isKind(k) || !s) return null;
    const expected = Buffer.from(this.signature(u, k));
    const given = Buffer.from(s);
    return expected.length === given.length && timingSafeEqual(expected, given) ? { userId: u, kind: k } : null;
  }

  /** The page for a person to press the button on. */
  page(userId: string, kind: EmailKind): string {
    return `${this.origin}/email-preferences?${this.query(userId, kind)}`;
  }

  /** For mail clients' own Unsubscribe button (RFC 8058). */
  headers(userId: string, kind: EmailKind): Record<string, string> {
    return { 'List-Unsubscribe': `<${this.origin}/api/community/email/unsubscribe?${this.query(userId, kind)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
  }
}
