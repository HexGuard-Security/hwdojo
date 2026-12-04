import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { searchResultEditor } from './admin-search-result.ts';
import { fill, messages } from './session.ts';

/**
 * /admin/search: Search & links (spec #139). The landing page, /paths, /labs and Pricing, each
 * edited as its Google result (#157); and the redirects, which Admins add and remove (#158).
 * Every change goes out in the next content Release.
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

  // ---- Redirects (#158) ----
  interface Redirect {
    from: string;
    to: string;
    kind: string;
    reason: string | null;
    at: string;
    by: string;
    required: boolean;
  }
  const isAdmin = viewer.roles.includes('admin');
  const rStatus = $<HTMLElement>('[data-redirects-status]');
  const body = $<HTMLElement>('[data-redirects]');
  const cell = (...children: (Node | string)[]) => {
    const td = document.createElement('td');
    td.append(...children);
    return td;
  };
  const span = (className: string, text: string) => Object.assign(document.createElement('span'), { className, textContent: text });
  const loadRedirects = async () => {
    const res = await fetch('/api/admin/search/redirects', { credentials: 'same-origin' }).catch(() => null);
    body.setAttribute('aria-busy', 'false');
    if (!res?.ok) {
      rStatus.textContent = t('admin.search.loadFailed');
      return;
    }
    const rows = ((await res.json()) as { redirects: Redirect[] }).redirects;
    if (rows.length === 0) {
      const td = cell(t('admin.redirects.none'));
      td.colSpan = 5;
      td.className = 'muted';
      const tr = document.createElement('tr');
      tr.append(td);
      body.replaceChildren(tr);
      return;
    }
    body.replaceChildren(
      ...rows.map((r) => {
        const tr = document.createElement('tr');
        const action = cell();
        if (isAdmin && !r.required) {
          const b = Object.assign(document.createElement('button'), { type: 'button', className: 'button', textContent: t('admin.redirects.remove') });
          b.setAttribute('aria-label', t('admin.redirects.removeLabel', { from: r.from }));
          b.addEventListener('click', async () => {
            const res = await fetch('/api/admin/search/redirects/remove', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: r.from }) }).catch(() => null);
            const code = res && !res.ok ? (((await res.json().catch(() => ({}))) as { code?: string }).code ?? '') : '';
            rStatus.textContent = res?.ok ? t('admin.redirects.removed', { from: r.from }) : (s[`admin.redirects.error.${code}`] ?? t('admin.error.generic'));
            await loadRedirects();
          });
          action.append(b);
        } else if (r.required) action.append(span('sub', t('admin.redirects.kept')));
        tr.append(cell(span('path', r.from)), cell(span('path', r.to)), cell(r.reason ?? ''), cell(r.by, span('sub', formatDateTime(new Date(r.at), tz))), action);
        return tr;
      }),
    );
  };
  await loadRedirects();

  const dialog = $<HTMLDialogElement>('[data-redirect-dialog]');
  const field = (sel: string) => $<HTMLInputElement>(sel, dialog);
  const error = $<HTMLElement>('[data-redirect-error]', dialog);
  const add = $<HTMLButtonElement>('[data-add-redirect]');
  add.hidden = !isAdmin;
  add.addEventListener('click', () => {
    for (const sel of ['[data-redirect-from]', '[data-redirect-to]', '[data-redirect-why]']) field(sel).value = '';
    error.textContent = '';
    dialog.showModal();
  });
  $<HTMLButtonElement>('[data-redirect-save]', dialog).addEventListener('click', async (e) => {
    e.preventDefault();
    const res = await fetch('/api/admin/search/redirects', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ from: field('[data-redirect-from]').value, to: field('[data-redirect-to]').value, reason: field('[data-redirect-why]').value }),
    }).catch(() => null);
    if (!res?.ok) {
      const body = res ? ((await res.json().catch(() => ({}))) as { code?: string; message?: string }) : {};
      error.textContent = body.code === 'BAD_REQUEST' && body.message ? body.message : (s[`admin.redirects.error.${body.code ?? ''}`] ?? t('admin.error.generic'));
      return;
    }
    const added = (await res.json()) as { from: string; to: string };
    dialog.close();
    rStatus.textContent = t('admin.redirects.added', added);
    await loadRedirects();
  });
}
