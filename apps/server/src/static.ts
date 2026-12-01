/**
 * Cache policy for files from the static site build.
 * Astro puts content-hashed assets under `/_astro/`, so they never change and
 * can be cached forever. Everything else (HTML above all) must revalidate, so a
 * Release is visible immediately.
 */
export function cacheControlFor(path: string): string {
  return path.startsWith('/_astro/') ? 'public, max-age=31536000, immutable' : 'no-cache';
}
