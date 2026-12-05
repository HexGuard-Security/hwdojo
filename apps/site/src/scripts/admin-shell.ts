import { adminViewer } from './admin-gate.ts';
import { paginateAdminLists } from './admin-pager.ts';

// Long lists page 25 rows at a time, on every admin page.
paginateAdminLists();

/** The admin sidebar shows only the sections this viewer may use; the rest stay hidden. */
const result = await adminViewer();
if ('viewer' in result) {
  const allowed = new Set(result.viewer.sections);
  for (const item of document.querySelectorAll<HTMLElement>('[data-admin-section]')) item.hidden = !allowed.has(item.dataset.adminSection ?? '');
  for (const group of document.querySelectorAll<HTMLElement>('[data-admin-group]')) {
    group.hidden = !group.querySelector('[data-admin-section]:not([hidden])');
  }
}

/** Sets a section's badge (a count of waiting work); 0 hides it. Used by later sections. */
export function setBadge(section: string, count: number) {
  const badge = document.querySelector<HTMLElement>(`[data-admin-badge="${CSS.escape(section)}"]`);
  if (!badge) return;
  badge.hidden = count <= 0;
  badge.textContent = count > 0 ? String(count) : '';
  badge.setAttribute('aria-label', `${count} waiting`);
}
