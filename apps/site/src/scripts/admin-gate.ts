import { fill } from './session.ts';

/** Who is looking at the admin, from /api/admin/me (spec #139, ticket #141). */
export interface AdminViewer {
  id: string;
  roles: ('admin' | 'editor' | 'reviewer' | 'moderator')[];
  /** Sections this viewer may use, in sidebar order. */
  sections: string[];
  /** Public byline on Articles (#155), or null. */
  authorName: string | null;
}
type Lookup = { viewer: AdminViewer } | { code: string };

let lookup: Promise<Lookup> | undefined;
/** One /api/admin/me request per page, shared by the sidebar and the page's own script. */
export function adminViewer(): Promise<Lookup> {
  lookup ??= fetch('/api/admin/me', { credentials: 'same-origin' }).then(async (res) =>
    res.ok ? { viewer: (await res.json()) as AdminViewer } : { code: ((await res.json().catch(() => ({}))) as { code?: string }).code ?? 'SIGN_IN_REQUIRED' },
  );
  return lookup;
}

/**
 * Shared by the admin pages: returns the viewer if they may use `section`; otherwise explains
 * why in [data-gate] (with a Sign In link when signing in helps) and returns null.
 */
export async function adminGate(strings: Record<string, string>, next: string, section: string): Promise<AdminViewer | null> {
  const result = await adminViewer();
  if ('viewer' in result && result.viewer.sections.includes(section)) return result.viewer;
  const code = 'viewer' in result ? 'SECTION' : result.code;
  const gate = document.querySelector<HTMLElement>('[data-gate]');
  if (gate) {
    gate.hidden = false;
    const key = code === 'SECTION' ? 'admin.forbiddenSection' : code === 'ADMIN_REQUIRED' ? 'admin.forbidden' : code === 'RECENT_SIGN_IN_REQUIRED' ? 'admin.signInAgain' : 'admin.signIn';
    gate.textContent = fill(strings[key] ?? key, {});
    if (code !== 'ADMIN_REQUIRED' && code !== 'SECTION') {
      const a = document.createElement('a');
      a.className = 'button primary';
      a.href = `/sign-in?next=${encodeURIComponent(next)}`;
      a.textContent = 'Sign In';
      gate.append(' ', a);
    }
  }
  return null;
}
