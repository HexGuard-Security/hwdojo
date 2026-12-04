import { formatDateTime } from '@hwdojo/shared/format';
import { adminViewer } from './admin-gate.ts';
import { publishDialog } from './admin-publish.ts';
import { fill, messages } from './session.ts';

/**
 * /admin/content: the Content list (spec #139, ticket #144). Everyone with a role sees it;
 * Editors and Admins start Drafts, delete their own never-published ones and Publish (after a
 * production-build check), now or at a time (#150); Admins Retire and Restore.
 */
interface Item {
  id: number;
  kind: 'path' | 'lesson' | 'lab' | 'article' | 'term';
  slug: string;
  url: string;
  title: string;
  path: string | null;
  state: 'draft' | 'published' | 'retired';
  hasChanges: boolean;
  publishError: string | null;
  publishing: string | null;
  reviewAsked: boolean;
  scheduledAt: string | null;
  changedAt: string | null;
  changedBy: string | null;
  neverPublished: boolean;
  createdByViewer: boolean;
  readOnly: boolean;
}

const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel);
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const api = (path: string, body?: unknown) =>
  fetch(`/api/admin/content${path}`, { credentials: 'same-origin', ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
const codeOf = async (res: Response) => ((await res.json().catch(() => ({}))) as { code?: string }).code ?? '';

const lookup = await adminViewer();
if ('viewer' in lookup && lookup.viewer.sections.includes('content')) {
  const roles = lookup.viewer.roles;
  const isAdmin = roles.includes('admin');
  const canEdit = isAdmin || roles.includes('editor');
  const body = $<HTMLElement>('[data-items]')!;
  const status = $<HTMLElement>('[data-content-status]')!;
  let items: Item[] = [];
  let kind = 'all';
  let filter = '';

  /** The state chips for an item (#122). */
  const chips = (i: Item) => {
    const out: HTMLElement[] = [];
    const chip = (key: string, cls: string, v: Record<string, string> = {}) => out.push(el('span', { className: `chip ${cls}`, textContent: t(`admin.content.chip.${key}`, v) }));
    if (i.state === 'retired') chip('retired', 'retired');
    else if (i.state === 'draft') chip(i.reviewAsked ? 'review' : 'draft', 'draft');
    else chip(i.hasChanges ? 'changes' : 'published', i.hasChanges ? 'changes' : 'published');
    if (i.reviewAsked && i.state !== 'draft') chip('reviewAsked', 'review');
    if (i.scheduledAt) chip('scheduled', 'scheduled', { when: formatDateTime(new Date(i.scheduledAt), tz) });
    if (i.publishing) chip('publishing', 'publishing');
    if (i.publishError) chip('failed', 'failed');
    return out;
  };

  const draw = () => {
    const rows = items.filter((i) => (kind === 'all' || i.kind === kind) && i.title.toLowerCase().includes(filter));
    body.setAttribute('aria-busy', 'false');
    if (rows.length === 0) {
      body.replaceChildren(el('tr', {}, el('td', { colSpan: 5, className: 'muted', textContent: t(kind === 'article' ? 'admin.content.noneArticles' : kind === 'term' ? 'admin.content.noneTerms' : 'admin.content.none') })));
      return;
    }
    body.replaceChildren(
      ...rows.map((i) => {
        const editHref = `/admin/content/edit?id=${i.id}`;
        const title = el('td', {}, i.readOnly ? el('a', { href: i.url, textContent: i.title }) : el('a', { href: editHref, textContent: i.title }));
        if (i.path) title.append(el('span', { className: 'sub', textContent: i.path }));
        const state = el('td', {}, ...chips(i));
        if (i.publishError) state.append(el('span', { className: 'failed-why', textContent: i.publishError }));
        const changed = el('td', { textContent: i.readOnly ? t('admin.content.inGit') : i.changedAt ? t('admin.content.changed', { who: i.changedBy ?? '—', when: formatDateTime(new Date(i.changedAt), tz) }) : '' });
        const actions = el('td', {}, el('div', { className: 'actions' }));
        const bar = actions.firstElementChild as HTMLElement;
        const button = (label: string, run: () => void) => {
          const b = el('button', { type: 'button', className: 'button', textContent: label });
          b.addEventListener('click', run);
          bar.append(b);
        };
        if (!i.readOnly) bar.append(el('a', { className: 'button', href: editHref, textContent: t(canEdit && i.state !== 'retired' ? 'admin.content.edit' : 'admin.content.read') }));
        if (!i.readOnly) bar.append(el('a', { className: 'button', href: `/admin/content/preview?id=${i.id}`, textContent: t('admin.preview.open') }));
        if (i.state !== 'draft') bar.append(el('a', { className: 'button', href: i.url, textContent: t('admin.content.view') }));
        if (!i.readOnly && canEdit) {
          if ((i.state === 'draft' || i.hasChanges) && !i.publishing) button(t('admin.content.publish'), () => void publish(i));
          if (i.scheduledAt && !i.publishing) button(t('admin.content.cancelSchedule'), () => void cancelSchedule(i));
          if (i.neverPublished && (isAdmin || i.createdByViewer)) button(t('admin.content.delete'), () => void remove(i));
        }
        if (!i.readOnly && isAdmin && !i.publishing) {
          if (i.state === 'published') button(t('admin.content.retire'), () => void changeState(i, 'retire'));
          if (i.state === 'retired') button(t('admin.content.restore'), () => void changeState(i, 'restore'));
        }
        const kindCell = el('td', { textContent: t(`admin.content.one.${i.kind}`) });
        const tr = el('tr', {}, title, kindCell, state, changed, actions);
        tr.dataset.item = String(i.id);
        return tr;
      }),
    );
  };

  const load = async () => {
    const res = await api('/items');
    items = res.ok ? ((await res.json()) as { items: Item[] }).items : [];
    draw();
    const paths = $<HTMLSelectElement>('[data-new-path]');
    if (paths) paths.replaceChildren(...items.filter((i) => i.kind === 'path').map((p) => el('option', { value: p.slug, textContent: p.title })));
  };

  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-kind]')) {
    b.addEventListener('click', () => {
      kind = b.dataset.kind ?? 'all';
      for (const o of document.querySelectorAll<HTMLButtonElement>('[data-kind]')) o.setAttribute('aria-pressed', String(o === b));
      draw();
    });
  }
  $<HTMLInputElement>('[data-title-filter]')!.addEventListener('input', (e) => {
    filter = (e.target as HTMLInputElement).value.trim().toLowerCase();
    draw();
  });

  // ---- New… ----
  const newDialog = $<HTMLDialogElement>('[data-new-dialog]')!;
  const newKind = $<HTMLSelectElement>('[data-new-kind]')!;
  const pathRow = $<HTMLElement>('[data-new-path-row]')!;
  newKind.addEventListener('change', () => (pathRow.hidden = newKind.value !== 'lesson'));
  if (canEdit) {
    const open = $<HTMLButtonElement>('[data-new]')!;
    open.hidden = false;
    open.addEventListener('click', () => {
      $<HTMLInputElement>('[data-new-title]')!.value = '';
      $('[data-new-error]')!.textContent = '';
      pathRow.hidden = newKind.value !== 'lesson';
      newDialog.showModal();
    });
  }
  $<HTMLButtonElement>('[data-new-create]')!.addEventListener('click', async (e) => {
    e.preventDefault();
    const title = $<HTMLInputElement>('[data-new-title]')!.value.trim();
    const res = await api('/items', { kind: newKind.value, title, ...(newKind.value === 'lesson' ? { pathSlug: $<HTMLSelectElement>('[data-new-path]')!.value } : {}) });
    if (!res.ok) {
      $('[data-new-error]')!.textContent = s[`admin.content.error.${await codeOf(res)}`] ?? t('admin.error.generic');
      return;
    }
    newDialog.close();
    status.textContent = t('admin.content.created', { title });
    await load();
  });

  // ---- Publish… ----
  const publish = publishDialog({
    known: (id) => items.find((i) => i.id === id),
    done: async (message) => {
      status.textContent = message;
      await load();
    },
  });

  // ---- Cancel schedule (#150) ----
  const cancelSchedule = async (item: Item) => {
    const res = await api(`/items/${item.id}/schedule/cancel`, {});
    status.textContent = res.ok ? t('admin.content.scheduleCancelled', { title: item.title }) : (s[`admin.content.error.${await codeOf(res)}`] ?? t('admin.error.generic'));
    await load();
  };

  // ---- Delete… and Retire… / Restore… ----
  const confirmDialog = $<HTMLDialogElement>('[data-confirm-dialog]')!;
  const confirm = (title: string, bodyText: string): Promise<boolean> =>
    new Promise((resolve) => {
      $('[data-confirm-title]')!.textContent = title;
      $('[data-confirm-body]')!.textContent = bodyText;
      confirmDialog.returnValue = '';
      confirmDialog.showModal();
      confirmDialog.addEventListener('close', () => resolve(confirmDialog.returnValue === 'confirm'), { once: true });
    });
  const remove = async (item: Item) => {
    if (!(await confirm(t('admin.content.deleteTitle', { title: item.title }), t('admin.content.deleteBody')))) return;
    const res = await api(`/items/${item.id}/delete`, {});
    status.textContent = res.ok ? t('admin.content.deleted', { title: item.title }) : (s[`admin.content.error.${await codeOf(res)}`] ?? t('admin.error.generic'));
    await load();
  };
  const reasonDialog = $<HTMLDialogElement>('[data-reason-dialog]')!;
  const askReason = (title: string): Promise<string | null> =>
    new Promise((resolve) => {
      $('[data-reason-title]')!.textContent = title;
      const field = $<HTMLTextAreaElement>('#reason')!;
      field.value = '';
      reasonDialog.returnValue = '';
      reasonDialog.showModal();
      reasonDialog.addEventListener('close', () => resolve(reasonDialog.returnValue === 'confirm' ? field.value.trim() : null), { once: true });
    });
  const changeState = async (item: Item, action: 'retire' | 'restore') => {
    const reason = await askReason(t(action === 'retire' ? 'admin.content.retireTitle' : 'admin.content.restoreTitle', { title: item.title }));
    if (!reason) return;
    const res = await api(`/items/${item.id}/${action}`, { reason });
    status.textContent = res.ok ? t('admin.content.stateChanged', { title: item.title }) : (s[`admin.content.error.${await codeOf(res)}`] ?? t('admin.error.generic'));
    await load();
  };

  await load();
}
