import { fixedClock } from '@hwdojo/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { totpAt } from '../src/auth/totp.ts';
import { latestEmail } from '../src/email/sink.ts';
import { emailCodeRequests, sessions, userMfa, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
let n = 0;
const STEP = 30_000;
const at = (secret: string, steps = 0) => totpAt(secret, NOW.getTime() + steps * STEP);

async function setup() {
  const ctx = await authApp(database.current);
  n += 1;
  const email = `mfa-${n}-${Date.now()}@test.hwdojo.com`;
  const browser = () => new Browser(ctx.app, `203.0.113.${((n * 7) % 200) + 20}`);
  const me = browser();
  await me.signInWithCode(database.current, email);
  const [row] = await database.current.db.select({ id: users.id }).from(users).where(eq(users.email, email));
  return { ...ctx, email, id: row!.id, me, browser };
}
const post = (b: Browser, path: string, json: unknown = {}) => b.fetch(`/api/account${path}`, { method: 'POST', json });

/** Sets up and turns on the authenticator, playing the app at NOW. */
async function turnOn(b: Browser) {
  const setupRes = (await (await post(b, '/mfa/setup')).json()) as { secret: string; uri: string; qrSvg: string };
  const enabled = (await (await post(b, '/mfa/enable', { code: at(setupRes.secret) })).json()) as { backupCodes: string[] };
  return { secret: setupRes.secret, uri: setupRes.uri, qrSvg: setupRes.qrSvg, backupCodes: enabled.backupCodes };
}

describe('two-step sign-in', () => {
  it('is set up with a QR code and turned on by the first code, which shows ten backup codes once', async () => {
    const { me, email, id } = await setup();
    expect(await (await me.fetch('/api/account/mfa')).json()).toEqual({ on: false, since: null, backupCodesLeft: 0 });
    const s = (await (await post(me, '/mfa/setup')).json()) as { secret: string; uri: string; qrSvg: string };
    expect(s.uri).toBe(`otpauth://totp/hwdojo%3A${encodeURIComponent(email)}?secret=${s.secret}&issuer=hwdojo`);
    expect(s.qrSvg).toMatch(/^<svg/);
    expect((await post(me, '/mfa/enable', { code: '000000' })).status).toBe(400);
    const res = await post(me, '/mfa/enable', { code: at(s.secret) });
    const { backupCodes } = (await res.json()) as { backupCodes: string[] };
    expect(backupCodes).toHaveLength(10);
    expect(backupCodes.every((c) => /^[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(c))).toBe(true);
    expect(await (await me.fetch('/api/account/mfa')).json()).toMatchObject({ on: true, backupCodesLeft: 10 });

    // Stored: the secret encrypted, the backup codes hashed.
    const [row] = await database.current.db.select().from(userMfa).where(eq(userMfa.userId, id));
    expect(row!.secret).not.toContain(s.secret);
    expect(JSON.stringify(row!.backupCodes)).not.toContain(backupCodes[0]!.replace('-', ''));
    // The session that turned it on stays signed in.
    expect((await me.session())?.user).toBeTruthy();
  });

  it('holds every new sign-in until a code: signed out everywhere meanwhile, then signed in', async () => {
    const { me, email, browser } = await setup();
    const { secret } = await turnOn(me);
    const other = browser();
    expect((await other.signInWithCode(database.current, email)).ok).toBe(true);

    // Pending: no session for the site, the Account API or Better Auth's other endpoints.
    expect(await other.session()).toBeNull();
    expect((await other.fetch('/api/account/settings')).status).toBe(401);
    expect((await other.fetch('/api/auth/list-sessions')).status).toBe(403);
    expect(await (await other.fetch('/api/account/mfa/challenge')).json()).toEqual({ pending: true });
    const [pending] = await database.current.db.select({ p: sessions.mfaPending }).from(sessions).where(eq(sessions.mfaPending, true));
    expect(pending?.p).toBe(true);

    expect((await post(other, '/mfa/challenge', { code: '123456' })).status).toBe(400);
    expect((await post(other, '/mfa/challenge', { code: at(secret, 1) })).status).toBe(200);
    expect((await other.session())?.user).toMatchObject({ email });
    expect(await (await other.fetch('/api/account/mfa/challenge')).json()).toEqual({ pending: false });
  });

  it('never takes the same code twice, and takes each backup code once', async () => {
    const { me, email, browser } = await setup();
    const { secret, backupCodes } = await turnOn(me);
    const a = browser();
    await a.signInWithCode(database.current, email);
    expect((await post(a, '/mfa/challenge', { code: at(secret, 1) })).status).toBe(200);
    const b = browser();
    await b.signInWithCode(database.current, email);
    expect((await post(b, '/mfa/challenge', { code: at(secret, 1) })).status).toBe(400);
    expect((await post(b, '/mfa/challenge', { code: backupCodes[0]!.toLowerCase() })).status).toBe(200);
    // A fourth sign-in for the same address in one test: lift the per-address code limit.
    await database.current.db.delete(emailCodeRequests);
    const c = browser();
    await c.signInWithCode(database.current, email);
    expect((await post(c, '/mfa/challenge', { code: backupCodes[0]! })).status).toBe(400);
    expect(await (await me.fetch('/api/account/mfa')).json()).toMatchObject({ backupCodesLeft: 9 });
  });

  it('locks for 15 minutes after five wrong codes, even for the right one', async () => {
    const { me, email, browser } = await setup();
    const { backupCodes } = await turnOn(me);
    const other = browser();
    await other.signInWithCode(database.current, email);
    for (let i = 0; i < 4; i++) expect((await post(other, '/mfa/challenge', { code: '111111' })).status).toBe(400);
    expect((await post(other, '/mfa/challenge', { code: '111111' })).status).toBe(429);
    expect((await post(other, '/mfa/challenge', { code: backupCodes[1]! })).status).toBe(429);
    expect(await other.session()).toBeNull();
  });

  it('makes new backup codes and turns off only with a code; then sign-ins go straight through', async () => {
    const { me, email, browser } = await setup();
    const { backupCodes } = await turnOn(me);
    expect((await post(me, '/mfa/backup-codes', { code: '000000' })).status).toBe(400);
    const fresh = (await (await post(me, '/mfa/backup-codes', { code: backupCodes[2]! })).json()) as { backupCodes: string[] };
    expect(fresh.backupCodes).toHaveLength(10);
    expect((await post(me, '/mfa/disable', { code: backupCodes[3]! })).status).toBe(400); // the old set is gone
    expect((await post(me, '/mfa/disable', { code: fresh.backupCodes[0]! })).status).toBe(200);
    expect(await (await me.fetch('/api/account/mfa')).json()).toMatchObject({ on: false });
    const other = browser();
    await other.signInWithCode(database.current, email);
    expect((await other.session())?.user).toMatchObject({ email });
  });

  it('needs a signed-in, same-origin request to change anything', async () => {
    const { app } = await setup();
    const stranger = new Browser(app);
    expect((await stranger.fetch('/api/account/mfa')).status).toBe(401);
    expect((await post(stranger, '/mfa/setup')).status).toBe(401);
    expect((await post(stranger, '/mfa/challenge', { code: '123456' })).status).toBe(409);
  });
});

describe('support resets two-step sign-in', () => {
  it('an Admin turns it off for a locked-out Learner, with a reason: pending sign-ins end, the Learner is emailed, and the next sign-in goes straight through', async () => {
    const { app, me, email, id, browser } = await setup();
    await turnOn(me);
    const stuck = browser();
    await stuck.signInWithCode(database.current, email);
    expect(await stuck.session()).toBeNull();

    // An Admin, signed in fresh.
    const adminEmail = `mfa-admin-${Date.now()}@test.hwdojo.com`;
    const admin = new Browser(app, '203.0.113.250');
    await admin.signInWithCode(database.current, adminEmail);
    await new Admin(database.current.db, fixedClock(NOW)).bootstrapAdmin(adminEmail);
    await database.current.db.delete(emailCodeRequests);
    await admin.signInWithCode(database.current, adminEmail);
    const [adminRow] = await database.current.db.select({ id: users.id }).from(users).where(eq(users.email, adminEmail));

    const view = async () => (await (await admin.fetch(`/api/admin/accounts/${id}`)).json()) as { twoStep: { on: boolean; backupCodesLeft: number }; audit: { action: string; reason: string }[] };
    expect((await view()).twoStep).toMatchObject({ on: true, backupCodesLeft: 10 });
    const reset = (json: unknown, who = id) => admin.fetch(`/api/admin/accounts/${who}/two-step/reset`, { method: 'POST', json });
    expect((await reset({})).status).toBe(400); // a reason is required
    expect((await reset({ reason: 'Lost phone; confirmed by email from their address' }, adminRow!.id)).status).toBe(409); // not their own
    expect((await reset({ reason: 'Lost phone; confirmed by email from their address' })).status).toBe(200);
    expect((await reset({ reason: 'again' })).status).toBe(409);

    const after = await view();
    expect(after.twoStep).toMatchObject({ on: false });
    expect(after.audit[0]).toMatchObject({ action: 'reset-two-step', reason: 'Lost phone; confirmed by email from their address' });
    expect(await database.current.db.select().from(userMfa).where(eq(userMfa.userId, id))).toEqual([]);
    expect((await database.current.db.select().from(sessions).where(eq(sessions.userId, id))).filter((x) => x.mfaPending)).toEqual([]);
    expect((await latestEmail(database.current.db, email, 'two-step-reset'))?.text).toContain('turned off two-step sign-in');

    await database.current.db.delete(emailCodeRequests);
    const back = browser();
    await back.signInWithCode(database.current, email);
    expect((await back.session())?.user).toMatchObject({ email });
    // A Learner can't use the admin route.
    expect((await back.fetch(`/api/admin/accounts/${id}/two-step/reset`, { method: 'POST', json: { reason: 'x' } })).status).toBe(404);
  });
});
