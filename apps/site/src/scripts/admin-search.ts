import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { searchResultEditor } from './admin-search-result.ts';
import { fill, messages } from './session.ts';

/**
 * /admin/search: Search & links (spec #139, ticket #157). The landing page, /paths, /labs and
 * Pricing, each edited as its Google result; Save puts the change in the next content Release.
 */
interface SitePage {
  page: string;
  title: string | null;
  description: string | null;
  changedAt: string | null;
  changedBy: string | null;
}
const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

const viewer = await adminGate(s, '/admin/search', 'search');
if (viewer) {
  $<HTMLElement>('[data-admin]').hidden = false;
  const status = $<HTMLElement>('[data-search-status]');
  const res = await fetch('/api/admin/search/pages', { credentials: 'same-origin' }).catch(() => null);
  const pages = res?.ok ? ((await res.json()) as { pages: SitePage[] }).pages : null;
  if (!pages) status.textContent = t('admin.search.loadFailed');
  for (const box of document.querySelectorAll<HTMLElement>('[data-site-page]')) {
    const id = box.dataset.sitePage!;
    const page = pages?.find((p) => p.page === id);
    const defaults = JSON.parse(box.dataset.defaults ?? '{}') as { title: string; description: string };
    const save = $<HTMLButtonElement>('[data-save]', box);
    const changed = $<HTMLElement>('[data-changed]', box);
    const drawChanged = (p: SitePage | undefined) => (changed.textContent = p?.changedAt ? t('admin.search.changed', { who: p.changedBy ?? '', when: formatDateTime(new Date(p.changedAt), tz) }) : '');
    drawChanged(page);
    const result = searchResultEditor({
      root: $<HTMLElement>('[data-result]', box),
      id: `page-${id}`,
      url: box.dataset.url ?? '/',
      title: page?.title ?? null,
      description: page?.description ?? null,
      defaults: () => defaults,
      t,
      onInput: () => (save.disabled = false),
    });
    if (!pages) result.setReadOnly(true);
    save.addEventListener('click', async () => {
      save.disabled = true;
      const r = await fetch(`/api/admin/search/pages/${id}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(result.value()) }).catch(() => null);
      if (!r?.ok) {
        status.textContent = t('admin.error.generic');
        save.disabled = false;
        return;
      }
      const name = t(`admin.search.page.${id}`);
      status.textContent = t('admin.search.saved', { page: name });
      const again = await fetch('/api/admin/search/pages', { credentials: 'same-origin' }).catch(() => null);
      if (again?.ok) drawChanged(((await again.json()) as { pages: SitePage[] }).pages.find((p) => p.page === id));
    });
  }
}
