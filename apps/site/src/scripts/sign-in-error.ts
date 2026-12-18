/**
 * Why a Google or GitHub sign-in came back to the sign-in page. The server adds `error` to the
 * address it sends people back to: `BANNED_USER` for a disabled Account (Better Auth's admin
 * plugin), anything else for a sign-in that failed.
 */
export function signInError(search: string): 'signIn.error.disabled' | 'signIn.error.oauth' | null {
  const errors = new URLSearchParams(search).getAll('error');
  if (errors.length === 0) return null;
  return errors.includes('BANNED_USER') ? 'signIn.error.disabled' : 'signIn.error.oauth';
}
