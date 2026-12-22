/** Remember only a section fragment in this browser, separately for each account and lesson. */
const key = (id: string, url: string) => 'hwdojo.section.v1:' + id + ':' + url.replace(/\/+$/, '');
export function saveSection(id: string, url: string, hash: string | undefined) {
  try {
    if (hash) localStorage.setItem(key(id, url), hash);
    else localStorage.removeItem(key(id, url));
  } catch { /* The lesson still opens normally when browser storage is unavailable. */ }
}

export function resumeSection(id: string, url: string): string {
  try {
    const hash = localStorage.getItem(key(id, url));
    if (hash && /^#[^\s#]{1,300}$/.test(hash)) return url + hash;
  } catch { /* No saved position. */ }
  return url;
}
