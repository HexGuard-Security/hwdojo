import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } from 'node:crypto';
import { type Clock, systemClock } from '@hwdojo/shared';
import { and, eq, isNotNull } from 'drizzle-orm';
import { renderSVG } from 'uqr';
import type { Db } from '../db.ts';
import { sessions, userMfa, users } from '../schema.ts';
import { matchStep, newSecret, otpauthUri } from './totp.ts';

/** Wrong codes in a row before the second step locks, and for how long. */
export const MFA_LOCK = { attempts: 5, minutes: 15 };
export const BACKUP_CODE_COUNT = 10;

export type MfaError = 'NOT_SET_UP' | 'ALREADY_ON' | 'NOT_ON' | 'WRONG_CODE' | 'LOCKED';

/** A backup code: ten letters and digits in two groups (no 0/O, 1/I/L), e.g. 7KXQ2-MFH9C. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newBackupCode = () => {
  const c = Array.from({ length: 10 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return `${c.slice(0, 5)}-${c.slice(5)}`;
};
const normalizeBackup = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashBackup = (code: string) => createHash('sha256').update(normalizeBackup(code)).digest('hex');

/**
 * Two-step sign-in with an authenticator app (TOTP), plus single-use backup codes. A session
 * started by an Account with it on is marked pending until a code is entered (see auth.ts and the
 * gate); everything here is per Account.
 */
export class Mfa {
  private readonly key: Buffer;
  private readonly db: Db;
  private readonly clock: Clock;
  constructor(db: Db, authSecret: string, clock: Clock = systemClock) {
    this.db = db;
    this.clock = clock;
    this.key = createHash('sha256').update(`hwdojo-mfa:${authSecret}`).digest();
  }

  private seal(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
  }

  private open(sealed: string): string {
    const [iv, tag, data] = sealed.split('.').map((p) => Buffer.from(p, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv!);
    decipher.setAuthTag(tag!);
    return Buffer.concat([decipher.update(data!), decipher.final()]).toString('utf8');
  }

  private async row(userId: string) {
    const [row] = await this.db.select().from(userMfa).where(eq(userMfa.userId, userId));
    return row ?? null;
  }

  /** Whether new sessions for this Account need a code. */
  async isOn(userId: string): Promise<boolean> {
    const [row] = await this.db.select({ userId: userMfa.userId }).from(userMfa).where(and(eq(userMfa.userId, userId), isNotNull(userMfa.enabledAt)));
    return Boolean(row);
  }

  async status(userId: string) {
    const row = await this.row(userId);
    return { on: Boolean(row?.enabledAt), since: row?.enabledAt?.toISOString() ?? null, backupCodesLeft: row?.enabledAt ? row.backupCodes.length : 0 };
  }

  /** Starts (or restarts) setting up: a new secret, shown once as a QR code and as text. */
  async setup(userId: string): Promise<{ secret: string; uri: string; qrSvg: string } | MfaError> {
    const [user] = await this.db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    if (!user) return 'NOT_SET_UP';
    const row = await this.row(userId);
    if (row?.enabledAt) return 'ALREADY_ON';
    const secret = newSecret();
    const sealed = this.seal(secret);
    await this.db
      .insert(userMfa)
      .values({ userId, pendingSecret: sealed, updatedAt: this.clock.now() })
      .onConflictDoUpdate({ target: userMfa.userId, set: { pendingSecret: sealed, updatedAt: this.clock.now() } });
    const uri = otpauthUri(secret, user.email);
    return { secret, uri, qrSvg: renderSVG(uri, { border: 1, whiteColor: '#ffffff', blackColor: '#000000' }) };
  }

  /** The first code from the app turns it on; the backup codes are shown this once. */
  async enable(userId: string, code: string): Promise<{ backupCodes: string[] } | MfaError> {
    const row = await this.row(userId);
    if (!row?.pendingSecret) return 'NOT_SET_UP';
    if (row.enabledAt) return 'ALREADY_ON';
    const secret = this.open(row.pendingSecret);
    const step = matchStep(secret, code.trim(), this.clock.now().getTime());
    if (step === null) return 'WRONG_CODE';
    const codes = Array.from({ length: BACKUP_CODE_COUNT }, newBackupCode);
    await this.db
      .update(userMfa)
      .set({ secret: row.pendingSecret, pendingSecret: null, enabledAt: this.clock.now(), backupCodes: codes.map(hashBackup), lastStep: step, failedAttempts: 0, lockedUntil: null, updatedAt: this.clock.now() })
      .where(eq(userMfa.userId, userId));
    return { backupCodes: codes };
  }

  /**
   * Checks a code from the app, or a backup code (used up). Wrong codes count towards a short lock,
   * whatever they were for.
   */
  async check(userId: string, code: string): Promise<'ok' | MfaError> {
    const row = await this.row(userId);
    if (!row?.enabledAt || !row.secret) return 'NOT_ON';
    const now = this.clock.now();
    if (row.lockedUntil && row.lockedUntil > now) return 'LOCKED';
    const trimmed = code.trim();
    const step = /^\d{6}$/.test(trimmed) ? matchStep(this.open(row.secret), trimmed, now.getTime(), row.lastStep) : null;
    if (step !== null) {
      await this.db.update(userMfa).set({ lastStep: step, failedAttempts: 0, lockedUntil: null, updatedAt: now }).where(eq(userMfa.userId, userId));
      return 'ok';
    }
    const hash = hashBackup(trimmed);
    if (normalizeBackup(trimmed).length === 10 && row.backupCodes.includes(hash)) {
      await this.db
        .update(userMfa)
        .set({ backupCodes: row.backupCodes.filter((h) => h !== hash), failedAttempts: 0, lockedUntil: null, updatedAt: now })
        .where(eq(userMfa.userId, userId));
      return 'ok';
    }
    const failed = row.failedAttempts + 1;
    const locked = failed >= MFA_LOCK.attempts;
    await this.db
      .update(userMfa)
      .set({ failedAttempts: locked ? 0 : failed, lockedUntil: locked ? new Date(now.getTime() + MFA_LOCK.minutes * 60_000) : row.lockedUntil, updatedAt: now })
      .where(eq(userMfa.userId, userId));
    return locked ? 'LOCKED' : 'WRONG_CODE';
  }

  /** The second step of a sign-in: a right code makes the pending session a full one. */
  async completeSignIn(userId: string, sessionId: string, code: string): Promise<'ok' | MfaError> {
    const result = await this.check(userId, code);
    if (result === 'ok') await this.db.update(sessions).set({ mfaPending: false }).where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
    return result;
  }

  /** New backup codes (the old ones stop working), after a code. */
  async regenerate(userId: string, code: string): Promise<{ backupCodes: string[] } | MfaError> {
    const result = await this.check(userId, code);
    if (result !== 'ok') return result;
    const codes = Array.from({ length: BACKUP_CODE_COUNT }, newBackupCode);
    await this.db.update(userMfa).set({ backupCodes: codes.map(hashBackup), updatedAt: this.clock.now() }).where(eq(userMfa.userId, userId));
    return { backupCodes: codes };
  }

  /** Turns it off, after a code (from the app or a backup code). */
  async disable(userId: string, code: string): Promise<'ok' | MfaError> {
    const result = await this.check(userId, code);
    if (result !== 'ok') return result;
    await this.db.delete(userMfa).where(eq(userMfa.userId, userId));
    return 'ok';
  }
}
