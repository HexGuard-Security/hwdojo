/**
 * Only paths on this site are followed after sign-in. The value is read the way a browser reads it
 * (which drops tabs and newlines, and takes "\" for "/"), and anything that lands on another site, or
 * whose path a browser would read as another site ("//…"), goes home instead.
 */
export function safeNext(value: string | null): string {
  if (!value || !value.startsWith('/')) return '/';
  const base = 'https://next.invalid';
  try {
    const url = new URL(value, base);
    const path = `${url.pathname}${url.search}${url.hash}`;
    return url.origin === base && !path.startsWith('//') ? path : '/';
  } catch {
    return '/';
  }
}
