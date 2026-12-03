import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { fill, messages } from './session.ts';

/** /admin/metrics: fixed aggregate tables, a 7/30/90-day range, and a CSV per table. No charts, no drill-down. */
interface Table {
  id: string;
  title: string;
  question: string;
  columns: string[];
  rows: (string | number)[][];
}
const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

const status = document.querySelector<HTMLElement>('[data-status]');
const container = document.querySelector<HTMLElement>('[data-tables]');
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

function render(table: Table, days: number) {
  const numeric = table.columns.map((_, i) => table.rows.length > 0 && table.rows.every((r) => typeof r[i] === 'number'));
  const head = el('tr', {}, ...table.columns.map((c, i) => el('th', { scope: 'col', className: numeric[i] ? 'num' : '' }, c)));
  const body = table.rows.length
    ? table.rows.map((r) => el('tr', {}, ...r.map((v, i) => el('td', { className: numeric[i] ? 'num' : '' }, typeof v === 'number' ? v.toLocaleString() : v))))
    : [el('tr', {}, el('td', { colSpan: table.columns.length }, t('admin.empty')))];
  const id = `table-${table.id}`;
  return el(
    'section',
    { className: 'card' },
    el('h2', { id }, table.title),
    el('div', { className: 'scroll', tabIndex: 0, role: 'region' } as Partial<HTMLDivElement>, el('table', {}, el('caption', {}, table.question), el('thead', {}, head), el('tbody', {}, ...body))),
    el('a', { href: `/api/admin/metrics/${table.id}.csv?days=${days}`, download: '' }, t('admin.csv', { table: table.title })),
  );
}

async function load(days: number) {
  if (status) status.textContent = t('admin.loading');
  const res = await fetch(`/api/admin/metrics?days=${days}`, { credentials: 'same-origin' });
  if (!res.ok) {
    if (status) status.textContent = t('admin.error.generic');
    return;
  }
  const data = (await res.json()) as { generatedAt: string; tables: Table[] };
  container?.replaceChildren(...data.tables.map((table) => render(table, days)));
  for (const region of container?.querySelectorAll<HTMLElement>('[role="region"]') ?? []) {
    region.setAttribute('aria-labelledby', region.previousElementSibling?.id ?? '');
  }
  if (status) status.textContent = t('admin.generated', { date: formatDateTime(new Date(data.generatedAt), tz) });
}

if (await adminGate(s, '/admin/metrics', 'metrics')) {
  document.querySelector<HTMLElement>('[data-admin]')!.hidden = false;
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="range"]')) {
    radio.addEventListener('change', () => void load(Number(radio.value)));
  }
  void load(Number(document.querySelector<HTMLInputElement>('input[name="range"]:checked')?.value ?? 30));
}
