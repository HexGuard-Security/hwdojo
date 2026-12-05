import { fill, messages } from './session.ts';

/**
 * Pagination for the admin's long lists: every table body in the admin page, and lists marked
 * data-paginate, show 25 rows at a time with Previous and Next. Pages re-render their rows (they
 * never hide rows themselves), so the pager owns each row's `hidden` and starts again at page 1
 * whenever the rows are replaced. Short lists (25 or fewer) show no pager at all.
 */
export const PAGE_SIZE = 25;

const strings = (() => {
  try {
    return messages<string>('admin-messages');
  } catch {
    return {} as Record<string, string>;
  }
})();
const t = (k: string, fallback: string, v: Record<string, string> = {}) => fill(strings[k] ?? fallback, v);

/** Rows that count: real rows, not loading placeholders. */
const rowsOf = (list: HTMLElement) => [...list.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('ph-row'));

export function paginate(list: HTMLElement): void {
  if (list.dataset.paged) return;
  list.dataset.paged = 'true';
  let page = 0;
  const nav = document.createElement('nav');
  nav.className = 'pager';
  nav.hidden = true;
  const label = list.closest('section')?.querySelector('h2, h3')?.textContent?.trim();
  nav.setAttribute('aria-label', label ? t('admin.pager.labelOf', 'Pages of {list}', { list: label }) : t('admin.pager.label', 'Pages'));
  const prev = Object.assign(document.createElement('button'), { type: 'button', className: 'button', textContent: t('admin.pager.prev', 'Previous') });
  const next = Object.assign(document.createElement('button'), { type: 'button', className: 'button', textContent: t('admin.pager.next', 'Next') });
  const status = Object.assign(document.createElement('span'), { className: 'pager-status' });
  status.setAttribute('aria-live', 'polite');
  nav.append(prev, status, next);
  (list.closest('.scroll') ?? list.closest('table') ?? list).after(nav);

  const apply = () => {
    const rows = rowsOf(list);
    const pages = Math.ceil(rows.length / PAGE_SIZE);
    if (pages <= 1) {
      for (const r of rows) r.hidden = false;
      nav.hidden = true;
      return;
    }
    page = Math.min(page, pages - 1);
    rows.forEach((r, i) => (r.hidden = Math.floor(i / PAGE_SIZE) !== page));
    nav.hidden = false;
    prev.disabled = page === 0;
    next.disabled = page === pages - 1;
    const from = page * PAGE_SIZE + 1;
    const to = Math.min(rows.length, from + PAGE_SIZE - 1);
    status.textContent = t('admin.pager.status', 'Page {page} of {pages} · {from}–{to} of {total}', { page: String(page + 1), pages: String(pages), from: String(from), to: String(to), total: String(rows.length) });
  };
  const go = (delta: number) => {
    page += delta;
    apply();
    (list.closest('.scroll') ?? list.closest('table') ?? list).scrollIntoView({ block: 'nearest' });
  };
  prev.addEventListener('click', () => go(-1));
  next.addEventListener('click', () => go(1));
  // The page re-rendered its rows (new data, a filter, a sort): start again at page 1.
  new MutationObserver(() => {
    page = 0;
    apply();
  }).observe(list, { childList: true });
  apply();
}

const LISTS = '.admin-page tbody, .admin-page [data-paginate]';
/** Never inside the content or Checkpoint editors (a Lesson's own tables), editable text, or dialogs. */
const EXCLUDED = '[data-editor-page], .hw-editor, [contenteditable], dialog, [data-no-pager]';

/** Pages every long admin list now, and any added later (only when a list itself is added). */
export function paginateAdminLists(root: ParentNode = document): void {
  const consider = (el: Element) => {
    if (el instanceof HTMLElement && el.matches(LISTS) && !el.closest(EXCLUDED)) paginate(el);
  };
  for (const list of root.querySelectorAll(LISTS)) consider(list);
  const page = document.querySelector('.admin-page');
  if (!page) return;
  new MutationObserver((records) => {
    for (const r of records)
      for (const node of r.addedNodes) {
        if (!(node instanceof Element) || node.closest(EXCLUDED)) continue;
        consider(node);
        for (const inner of node.querySelectorAll(LISTS)) consider(inner);
      }
  }).observe(page, { childList: true, subtree: true });
}
