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

const squash = (handle: string) => handle.replace(/[-_]/g, '');
/** The reserved names that could pass for the crew or the site. The others are only addresses: "news_7" is fine. */
const IMITATED: ReadonlySet<string> = new Set([
  'admin', 'administrator', 'mod', 'moderator', 'moderators', 'hw101', 'h101', 'hwdojo', 'hexguard', 'crew', 'staff', 'support', 'root', 'system', 'official',
]);

/** A reserved name, or one of those with only separators or numbers added: "hw-101", "admin1". */
function looksReserved(handle: string): boolean {
  if (RESERVED_HANDLES.has(handle)) return true;
  for (let name = squash(handle); name; name = name.slice(0, -1)) {
    if (IMITATED.has(name)) return true;
    if (!/\d$/.test(name)) return false;
  }
  return false;
}

/** Whether this is written as handles are stored: taken or not, reserved or not. */
export const isHandle = (handle: string) => /^[a-z0-9_-]{3,24}$/.test(handle);

export type HandleCheck = { ok: true; handle: string } | { ok: false; reason: 'LENGTH' | 'CHARS' | 'RESERVED' };

export function checkHandle(raw: string): HandleCheck {
  const handle = raw.trim().toLowerCase();
  if (!/^[a-z0-9_-]*$/.test(handle)) return { ok: false, reason: 'CHARS' };
  if (handle.length < 3 || handle.length > 24) return { ok: false, reason: 'LENGTH' };
  if (looksReserved(handle)) return { ok: false, reason: 'RESERVED' };
  return { ok: true, handle };
}
