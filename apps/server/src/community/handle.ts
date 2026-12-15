/**
 * A Member's handle on hw101.me: the name in /u/<handle> and next to their posts. 3–24 characters of
 * a-z, 0-9, _ and -, stored lowercase, so it can never be an email, and never a name that could pass
 * for the crew or the site itself.
 */
export const RESERVED_HANDLES: ReadonlySet<string> = new Set([
  'admin', 'administrator', 'mod', 'moderator', 'moderators', 'hw101', 'h101', 'hwdojo', 'hexguard', 'crew', 'staff',
  'support', 'hello', 'help', 'root', 'system', 'official', 'null', 'undefined', 'me', 'u', 'join', 'settings',
  'sign-in', 'signin', 'forum', 'api', 'news', 'villages', 'talks', 'invite',
]);

export type HandleCheck = { ok: true; handle: string } | { ok: false; reason: 'LENGTH' | 'CHARS' | 'RESERVED' };

export function checkHandle(raw: string): HandleCheck {
  const handle = raw.trim().toLowerCase();
  if (!/^[a-z0-9_-]*$/.test(handle)) return { ok: false, reason: 'CHARS' };
  if (handle.length < 3 || handle.length > 24) return { ok: false, reason: 'LENGTH' };
  if (RESERVED_HANDLES.has(handle)) return { ok: false, reason: 'RESERVED' };
  return { ok: true, handle };
}
