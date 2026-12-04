import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { fill, messages } from './session.ts';

/** /admin/releases: code and content Releases, newest first; Roll Back for Admins on the newest live one. */
interface ReleaseRow {
  id: number;
  kind: 'code' | 'content';
  status: string;
  revision: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  items: { kind: string; url: string; title: string }[];
  canRollBack: boolean;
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

const viewer = await adminGate(s, '/admin/releases', 'releases');
if (viewer) {
  $<HTMLElement>('[data-admin]')!.hidden = false;
  const isAdmin = viewer.roles.includes('admin');
  const body = $<HTMLElement>('[data-releases]')!;
  const status = $<HTMLElement>('[data-releases-status]');

  const dialog = $<HTMLDialogElement>('[data-reason-dialog]')!;
  const askReason = (title: string): Promise<string | null> =>
    new Promise((resolve) => {
      $('[data-reason-title]')!.textContent = title;
      const field = $<HTMLTextAreaElement>('#reason')!;
      field.value = '';
      dialog.returnValue = '';
      dialog.showModal();
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm' ? field.value.trim() : null), { once: true });
    });

  const nameOf = (r: ReleaseRow) => (r.kind === 'code' ? t('admin.releases.code', { revision: (r.revision ?? '').slice(0, 12) }) : t('admin.releases.content', { id: String(r.id) }));

  const load = async () => {
    const res = await fetch('/api/admin/releases', { credentials: 'same-origin' });
    const rows = res.ok ? ((await res.json()) as { releases: ReleaseRow[] }).releases : [];
    body.setAttribute('aria-busy', 'false');
    if (rows.length === 0) {
      body.replaceChildren(el('tr', {}, el('td', { colSpan: 5, className: 'muted', textContent: t('admin.releases.none') })));
      return;
    }
    body.replaceChildren(
      ...rows.map((r) => {
        const changed =
          r.kind === 'code'
            ? el('span', { textContent: t('admin.releases.codeChanged', { revision: (r.revision ?? '').slice(0, 12) }) })
            : r.items.length === 0
              ? el('span', { textContent: t('admin.releases.noItems') })
              : el('ul', {}, ...r.items.map((i) => el('li', {}, el('a', { href: i.url, textContent: i.title }))));
        const state = el('td', {}, el('span', { className: `chip ${r.status}`, textContent: t(`admin.releases.state.${r.status}`) }));
        if (r.error) state.append(el('span', { className: 'error', textContent: r.error }));
        const actions = el('td');
        if (isAdmin && r.canRollBack) {
          const button = el('button', { type: 'button', className: 'button', textContent: t('admin.releases.rollBack') });
          button.addEventListener('click', async () => {
            const reason = await askReason(t('admin.releases.rollBackTitle', { release: nameOf(r) }));
            if (!reason) return;
            const res = await fetch(`/api/admin/releases/${r.id}/rollback`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason }) });
            const code = res.ok ? null : ((await res.json().catch(() => ({}))) as { code?: string }).code;
            if (status) status.textContent = res.ok ? t('admin.releases.rollBackAsked') : (s[`admin.releases.error.${code}`] ?? t('admin.error.generic'));
            await load();
          });
          actions.append(button);
        }
        return el('tr', {}, el('td', { textContent: nameOf(r) }), el('td', {}, changed), state, el('td', { textContent: formatDateTime(new Date(r.finishedAt ?? r.createdAt), tz) }), actions);
      }),
    );
  };
  await load();
}
