/** Lightweight session lookup for every page (no auth library, no string catalogue). */
export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

export async function currentUser(): Promise<SessionUser | null> {
  try {
    const res = await fetch('/api/auth/get-session', { credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    const data = (await res.json()) as { user?: SessionUser } | null;
    return data?.user ?? null;
  } catch {
    return null;
  }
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
