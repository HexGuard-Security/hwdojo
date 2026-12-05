import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { fill, messages } from './session.ts';

/** /admin/campaigns (spec #139, ticket #171): every Campaign, and starting a new one. */
interface Row {
  id: number;
  subject: string;
  state: string;
  scheduledAt: string | null;
  updatedAt: string;
  sent: number;
  visits: number;
}
const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
};

const viewer = await adminGate(s, '/admin/campaigns', 'campaigns');
if (viewer) {
  for (const section of document.querySelectorAll<HTMLElement>('[data-admin]')) section.hidden = false;
  const rows = $<HTMLElement>('[data-rows]');
  const res = await fetch('/api/admin/campaigns', { credentials: 'same-origin' }).catch(() => null);
  const data = res?.ok ? ((await res.json()) as { campaigns: Row[]; sendAllowed: boolean }) : null;
  rows.setAttribute('aria-busy', 'false');
  if (!data) rows.replaceChildren(el('tr', {}, el('td', { colSpan: 5, className: 'muted', textContent: t('admin.search.loadFailed') })));
  else {
    $<HTMLElement>('[data-privacy-off]').hidden = data.sendAllowed;
    rows.replaceChildren(
      ...(data.campaigns.length
        ? data.campaigns.map((c) =>
            el(
              'tr',
              {},
              el('td', {}, el('a', { href: `/admin/campaigns/edit?id=${c.id}`, textContent: c.subject })),
              el('td', { textContent: c.state === 'scheduled' && c.scheduledAt ? t('admin.camp.scheduledFor', { when: formatDateTime(new Date(c.scheduledAt), tz) }) : t(`admin.camp.state.${c.state}`) }),
              el('td', { className: 'num', textContent: String(c.sent) }),
              el('td', { className: 'num', textContent: String(c.visits) }),
              el('td', { textContent: formatDateTime(new Date(c.updatedAt), tz) }),
            ),
          )
        : [el('tr', {}, el('td', { colSpan: 5, className: 'muted', textContent: t('admin.camp.none') }))]),
    );
  }
  const form = $<HTMLFormElement>('[data-new]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const subject = (form.elements.namedItem('subject') as HTMLInputElement).value.trim();
    const error = $<HTMLElement>('[data-new-error]');
    error.textContent = '';
    if (!subject) return void (error.textContent = t('admin.camp.subjectNeeded'));
    const r = await fetch('/api/admin/campaigns', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subject }) }).catch(() => null);
    if (!r?.ok) return void (error.textContent = t('admin.camp.failed'));
    const { id } = (await r.json()) as { id: number };
    location.href = `/admin/campaigns/edit?id=${id}`;
  });
}
