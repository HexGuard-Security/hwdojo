/** Save only article slugs, on this browser. Articles and their links work without scripts or storage. */
export const savedArticlesKey = 'hwdojo.articles.saved.v1';
export function savedSlugs() {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(savedArticlesKey) ?? '[]');
    if (Array.isArray(data)) return new Set(data.filter((s): s is string => typeof s === 'string'));
  } catch { /* Private storage can be unavailable. */ }
  return new Set<string>();
}
