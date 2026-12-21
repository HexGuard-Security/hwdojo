import { Hono } from 'hono';
import { z } from 'zod';
import { codeOf, mfaStatus } from '../account/routes.ts';
import type { TurnstileVerifier } from '../auth/turnstile.ts';
import { january2027Download } from './magazine.ts';
import type { Community } from './service.ts';
import type { Forum } from './forum.ts';
import type { ForumPages } from './forum-pages.ts';
import { forumRoutes } from './forum-routes.ts';
import type { ForumImages } from './images.ts';
import type { Notifications } from './notifications.ts';
import type { Mfa } from '../auth/mfa.ts';
import type { RawSession } from '../auth/mfa-gate.ts';

export interface CommunityRouteDeps {
  /** hw101.me's origin: every write must come from it. */
  origin: string;
  /** Which sign-in providers hw101.me offers (its own GitHub app; Google once its callback is added). */
  providers: ('google' | 'github')[];
  mfa: Mfa;
  /** hw101.me's session as Better Auth returns it, pending two-step sign-in included. */
  rawSessionOf(request: Request): Promise<RawSession | null>;
  community: Community;
  /** Private files for January's issue, only when the server opts in. */
  january2027Dir?: string;
  turnstile: TurnstileVerifier;
  /** Milliseconds now, for the per-Account write limit. */
  now(): number;
  /** The forum (plan 3a), at /api/community/forum. */
  forum?: Forum;
  forumPages?: ForumPages;
  /** Emails about replies (plan 3b), and turning emails off from a link in one, at /api/community/email. */
  notifications?: Notifications;
  /** Images in posts (plan 3b). */
  forumImages?: ForumImages;
  email?: Hono;
}

/** Writes (join, edit, leave) per Account per hour. */
export const WRITES_PER_HOUR = 20;

/**
 * Characters nobody sees (zero-width, direction overrides): they make look-alike names and text that
 * reads backwards. What emoji and some scripts are written with is fine: a joiner inside an emoji or
 * after a letter of a script that uses them (Hindi, Bengali, Malayalam, Persian…), and a whole flag's tags.
 */
const JOINING = ['Arabic', 'Syriac', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Khmer', 'Myanmar', 'Mongolian'];
const SCRIPT_JOINER = new RegExp(`(?<=[${JOINING.map((s) => `\\p{Script_Extensions=${s}}`).join('')}])[\\u200C\\u200D]`, 'gu');
const invisible = (v: string) =>
  /\p{Cf}/u.test(
    v
      .replace(/(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})/gu, '')
      .replace(/\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{3,6}\u{E007F}/gu, '')
      .replace(SCRIPT_JOINER, ''),
  );

/** Text a person types: trimmed, with Windows line ends made plain, and no control characters but line breaks. */
const text = (max: number, min = 0) =>
  z
    .string()
    .transform((s) => s.replace(/\r\n?/g, '\n').trim())
    // No control characters but the line break.
    .pipe(z.string().min(min).max(max).refine((v) => ![...v].some((ch) => ch !== '\n' && (ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) && !invisible(v)));
/** As a person reads it: a letter outside a-z is one character, not its six or nine written-out ones. */
const readable = (href: string) => {
  try {
    return decodeURI(href);
  } catch {
    return href;
  }
};
/** A profile link: https only, no user or password in it, at most 200 characters, stored as a browser reads it. */
const link = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.');
    } catch {
      return false;
    }
  })
  .transform((v) => new URL(v).href)
  .refine((href) => readable(href).length <= 200);
/** A display name: one line. */
const name = () => text(50, 1).pipe(z.string().regex(/^[^\n]*$/));
const joinBody = z.object({ handle: z.string().max(64), displayName: name().optional(), cocVersion: z.string().max(20), adult: z.boolean() }).strict();
const editBody = z.object({ displayName: name().optional(), bio: text(280).optional(), links: z.array(link).max(4).optional(), notifyReplies: z.boolean().optional(), digest: z.boolean().optional() }).strict();
const fieldsOf = (error: z.ZodError) => [...new Set(error.issues.map((i) => String(i.path[0])))];

/** /api/community on hw101.me (plan 2): sign-in options, the second step of signing in, and Members. */
export function communityRoutes({ origin, providers, mfa, rawSessionOf, community, january2027Dir, turnstile, now, forum, forumPages, forumImages, notifications, email }: CommunityRouteDeps) {
  const app = new Hono();
  // Before the Origin check: a mail client's one-click unsubscribe has none (email-routes.ts).
  if (email) app.route('/email', email);
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('origin') !== origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
    await next();
  });

  app.get('/sign-in-options', (c) => c.json({ providers }));

  // The second step of signing in: the session exists but is pending until the authenticator code.
  app.get('/two-step', async (c) => {
    const raw = await rawSessionOf(c.req.raw);
    return c.json({ pending: Boolean(raw?.session.mfaPending) });
  });
  app.post('/two-step', async (c) => {
    const raw = await rawSessionOf(c.req.raw);
    if (!raw?.session.mfaPending) return c.json({ code: 'NOT_PENDING' }, 409);
    const parsed = await codeOf(c);
    if (!parsed.success) return c.json({ code: 'WRONG_CODE' }, 400);
    const result = await mfa.completeSignIn(raw.user.id, raw.session.id, parsed.data.code);
    return result === 'ok' ? c.json({ ok: true }) : c.json({ code: result }, mfaStatus[result]);
  });
  // The forum has its own limits (community/forum.ts), not the profile's writes per hour.
  if (forum) app.route('/forum', forumRoutes({ forum, rawSessionOf, ...(forumPages ? { pages: forumPages } : {}), ...(notifications ? { notifications } : {}), ...(forumImages ? { images: forumImages } : {}) }));

  // Everything below is the signed-in Member's own: a session past two-step sign-in, on an Account that isn't disabled.
  const writes = new Map<string, number[]>();
  const members = new Hono<{ Variables: { userId: string } }>();
  members.use('/magazine/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    if (!january2027Dir) return c.json({ code: 'NOT_FOUND' }, 404);
    return next();
  });
  members.use('*', async (c, next) => {
    const raw = await rawSessionOf(c.req.raw);
    if (!raw || raw.session.mfaPending) return c.json({ code: 'SIGN_IN_REQUIRED' }, 401);
    if ((raw.user as { banned?: boolean | null }).banned) return c.json({ code: 'DISABLED' }, 403);
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const since = now() - 60 * 60 * 1000;
      const recent = (writes.get(raw.user.id) ?? []).filter((t) => t > since);
      if (recent.length >= WRITES_PER_HOUR) return c.json({ code: 'TOO_MANY' }, 429);
      writes.set(raw.user.id, [...recent, now()]);
    }
    c.set('userId', raw.user.id);
    await next();
  });

  members.get('/me', async (c) => c.json({ member: await community.me(c.get('userId')) }));

  members.get('/magazine/2027-01/:file', async (c) => {
    if (!january2027Dir) return c.json({ code: 'NOT_FOUND' }, 404);
    if (!(await community.me(c.get('userId')))) return c.json({ code: 'NOT_MEMBER' }, 403);
    const file = await january2027Download(january2027Dir, c.req.param('file'), c.req.method === 'HEAD');
    if (!file) return c.json({ code: 'NOT_FOUND' }, 404);
    c.header('Content-Type', file.type);
    c.header('Content-Length', String(file.size));
    c.header('Content-Disposition', `attachment; filename="${file.name}"`);
    return c.newResponse(file.body as ReadableStream<Uint8Array> | null);
  });
  members.all('/magazine/*', (c) => c.json({ code: 'NOT_FOUND' }, 404));

  members.post('/join', async (c) => {
    if (!(await turnstile(c.req.header('x-turnstile-token'), c.req.header('cf-connecting-ip')))) return c.json({ code: 'TURNSTILE_FAILED' }, 403);
    const parsed = joinBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'INVALID', fields: fieldsOf(parsed.error) }, 400);
    const result = await community.join(c.get('userId'), parsed.data);
    if ('handle' in result) return c.json(result, 201);
    const status = result.code === 'HANDLE_INVALID' || result.code === 'NOT_ADULT' ? 400 : result.code === 'NOT_READY' ? 503 : 409;
    return c.json(result, status);
  });

  members.patch('/me', async (c) => {
    const parsed = editBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'INVALID', fields: fieldsOf(parsed.error) }, 400);
    const member = await community.update(c.get('userId'), parsed.data);
    return member ? c.json(member) : c.json({ code: 'NOT_MEMBER' }, 404);
  });

  members.post('/leave', async (c) => {
    const parsed = z.object({ handle: z.string().max(64) }).strict().safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'INVALID' }, 400);
    const result = await community.leave(c.get('userId'), parsed.data.handle);
    if (result === 'OK') return c.json({ ok: true });
    return c.json({ code: result }, result === 'NOT_MEMBER' ? 404 : 400);
  });

  app.route('/', members);
  return app;
}
