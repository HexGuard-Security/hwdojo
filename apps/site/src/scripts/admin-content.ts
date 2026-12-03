import { adminGate } from './admin-gate.ts';
import { fill, messages } from './session.ts';

/** /admin/content: the deployed Release and every Path and Lab, read-only. */
interface Content {
  release: { revision: string | null; name: string | null; contentSet: string };
  paths: { slug: string; title: string; status: string; items: number; inProgress: number; complete: number }[];
  labs: { slug: string; title: string; status: string; access: string; inProgress: number; complete: number }[];
}
const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const cell = (v: string | number) => Object.assign(document.createElement('td'), { textContent: String(v), className: typeof v === 'number' ? 'num' : '' });
const row = (...cells: (string | number)[]) => {
  const tr = document.createElement('tr');
  tr.append(...cells.map(cell));
  return tr;
};
const state = (status: string) => s[`status.${status}`] ?? status;

if (await adminGate(s, '/admin/content', 'content')) {
  document.querySelector<HTMLElement>('[data-admin]')!.hidden = false;
  const res = await fetch('/api/admin/content', { credentials: 'same-origin' });
  if (res.ok) {
    const c = (await res.json()) as Content;
    const facts: [string, string][] = [
      [t('admin.release'), c.release.name ?? t('admin.unknown')],
      [t('admin.revision'), c.release.revision?.slice(0, 12) ?? t('admin.unknown')],
      [t('admin.contentSet'), c.release.contentSet],
    ];
    document.querySelector('[data-release]')?.replaceChildren(
      ...facts.flatMap(([k, v]) => [Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v })]),
    );
    document.querySelector('[data-paths]')?.replaceChildren(...c.paths.map((p) => row(p.title, p.slug, state(p.status), p.items, p.inProgress, p.complete)));
    document.querySelector('[data-labs]')?.replaceChildren(...c.labs.map((l) => row(l.title, l.slug, state(l.status), l.access === 'paid' ? 'Paid' : 'Free', l.inProgress, l.complete)));
  }
}
