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

/**
 * Why signing in with an email code failed. Only a refusal from the server blames the code: with no
 * HTTP status (the connection dropped) or a server failure, the code may be right and is worth retrying.
 */
export function codeError({ code, status }: { code?: string; status?: number }): 'signIn.error.disabled' | 'signIn.error.tooMany' | 'signIn.error.generic' | 'signIn.error.code' {
  if (code === 'BANNED_USER') return 'signIn.error.disabled';
  if (status === 429) return 'signIn.error.tooMany';
  if (!status || status >= 500) return 'signIn.error.generic';
  return 'signIn.error.code';
}
