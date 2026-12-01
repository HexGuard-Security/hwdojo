import { fill } from './session.ts';

/**
 * Shared by the Admin pages: asks /api/admin/me and, unless the viewer may use
 * Admin, explains why in [data-gate] (with a Sign In link when signing in helps).
 */
export async function adminGate(strings: Record<string, string>, next: string): Promise<boolean> {
  const me = await fetch('/api/admin/me', { credentials: 'same-origin' });
  if (me.ok) return true;
  const code = ((await me.json().catch(() => ({}))) as { code?: string }).code;
  const gate = document.querySelector<HTMLElement>('[data-gate]');
  if (gate) {
    gate.hidden = false;
    const key = code === 'ADMIN_REQUIRED' ? 'admin.forbidden' : code === 'RECENT_SIGN_IN_REQUIRED' ? 'admin.signInAgain' : 'admin.signIn';
    gate.textContent = fill(strings[key] ?? key, {});
    if (code !== 'ADMIN_REQUIRED') {
      const a = document.createElement('a');
      a.className = 'button primary';
      a.href = `/sign-in?next=${encodeURIComponent(next)}`;
      a.textContent = 'Sign In';
      gate.append(' ', a);
    }
  }
  return false;
}
