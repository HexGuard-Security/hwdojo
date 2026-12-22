/** Lightweight session lookup for every page (no auth library, no string catalogue). */
export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

/**
 * 'terms': signed in with an Account made on hw101.me that hasn't accepted HWDOJO's Terms (plan 2).
 * The server treats it as signed out until it accepts, so every page does too.
 */
export type SessionState = { kind: 'signed-in'; user: SessionUser } | { kind: 'terms' } | { kind: 'signed-out' } | { kind: 'unknown' };

/** One lookup: signed in, signed out, or unknown (offline, server error). Never guesses. */
export async function lookupSession(fetcher: typeof fetch = fetch): Promise<SessionState> {
  try {
    const res = await fetcher('/api/auth/get-session', { credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (!res.ok) return { kind: 'unknown' };
    const data = (await res.json()) as { user?: SessionUser & { termsVersion?: string | null } } | null;
    if (data?.user && data.user.termsVersion === null) return { kind: 'terms' };
    return data?.user ? { kind: 'signed-in', user: data.user } : { kind: 'signed-out' };
  } catch {
    return { kind: 'unknown' };
  }
}

/** Pages an Account without HWDOJO's Terms may open: sign-in itself, the policies it is asked to accept, and help. */
const OPEN_WITHOUT_TERMS = /^\/(sign-in|legal|contact|account-deleted)(\/|\?|$)/;

/** Where an Account without HWDOJO's Terms is sent from this page (path and query), or null to stay. */
export function termsStep(state: SessionState, here: string): string | null {
  if (state.kind !== 'terms' || OPEN_WITHOUT_TERMS.test(here)) return null;
  return `/sign-in?step=terms&next=${encodeURIComponent(here)}`;
}

/** The page's session, looked up once and shared by every script; an unknown answer is retried once. */
let shared: Promise<SessionState> | undefined;
export function sessionState(retryAfterMs = 3000): Promise<SessionState> {
  shared ??= lookupSession().then(async (first) => {
    const state = first.kind === 'unknown' ? await new Promise((r) => setTimeout(r, retryAfterMs)).then(() => lookupSession()) : first;
    const to = termsStep(state, location.pathname + location.search);
    if (to) location.replace(to);
    return state;
  });
  return shared;
}

/** The signed-in user, or null when signed out or not known. */
export async function currentUser(): Promise<SessionUser | null> {
  const state = await sessionState();
  return state.kind === 'signed-in' ? state.user : null;
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => Array.from(w)[0]?.toUpperCase() ?? '')
    .join('') || '?';

/** Strings rendered at build time into a JSON data block, so scripts don't ship the catalogue. */
export function messages<K extends string>(id: string): Record<K, string> {
  const el = document.getElementById(id);
  return el?.textContent ? (JSON.parse(el.textContent) as Record<K, string>) : ({} as Record<K, string>);
}

export const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? `{${k}}`);
