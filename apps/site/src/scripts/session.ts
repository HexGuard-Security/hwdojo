/** Lightweight session lookup for every page (no auth library, no string catalogue). */
export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

export type SessionState = { kind: 'signed-in'; user: SessionUser } | { kind: 'signed-out' } | { kind: 'unknown' };

/** One lookup: signed in, signed out, or unknown (offline, server error). Never guesses. */
export async function lookupSession(fetcher: typeof fetch = fetch): Promise<SessionState> {
  try {
    const res = await fetcher('/api/auth/get-session', { credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (!res.ok) return { kind: 'unknown' };
    const data = (await res.json()) as { user?: SessionUser } | null;
    return data?.user ? { kind: 'signed-in', user: data.user } : { kind: 'signed-out' };
  } catch {
    return { kind: 'unknown' };
  }
}

/** The page's session, looked up once and shared by every script; an unknown answer is retried once. */
let shared: Promise<SessionState> | undefined;
export function sessionState(retryAfterMs = 3000): Promise<SessionState> {
  shared ??= lookupSession().then(async (first) => {
    if (first.kind !== 'unknown') return first;
    await new Promise((r) => setTimeout(r, retryAfterMs));
    return lookupSession();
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
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || '?';

/** Strings rendered at build time into a JSON data block, so scripts don't ship the catalogue. */
export function messages<K extends string>(id: string): Record<K, string> {
  const el = document.getElementById(id);
  return el?.textContent ? (JSON.parse(el.textContent) as Record<K, string>) : ({} as Record<K, string>);
}

export const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? `{${k}}`);
