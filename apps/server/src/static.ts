/**
 * Cache policy for files from the static site build.
 * Astro puts content-hashed assets under `/_astro/`, and the content build puts
 * content-hashed media under `/media/`, so they never change and can be cached
 * forever. Everything else (HTML above all) must revalidate, so a Release is
 * visible immediately.
 */
const IMMUTABLE_PREFIXES = ['/_astro/', '/media/'];

export function cacheControlFor(path: string): string {
  return IMMUTABLE_PREFIXES.some((p) => path.startsWith(p)) ? 'public, max-age=31536000, immutable' : 'no-cache';
}
