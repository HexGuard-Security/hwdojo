import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { fill, messages } from './session.ts';

/**
 * /admin/content/history?id=… (spec #139, ticket #149): an item's versions, a side-by-side
 * comparison of any two (or one with the live page), and Restore this version.
 */
interface Entry {
  id: number;
  kind: 'live' | 'published' | 'discarded' | 'working';
  at: string;
  by: string;
  note: string | null;
  release: { id: number; status: string } | null;
  title: string;
}
type Segment = { text: string; change?: 'removed' | 'added' };
interface Comparison {
  fields: { field: string; before: string; after: string }[];
  blocks: { kind: string; change: 'same' | 'changed' | 'added' | 'removed'; before: Segment[] | null; after: Segment[] | null }[];
}

const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('aria-') || k.startsWith('data-') || k === 'for') node.setAttribute(k, String(v));
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...children);
  return node;
};

const id = Number(new URLSearchParams(location.search).get('id'));
const viewer = await adminGate(s, location.pathname + location.search, 'content');
if (viewer && Number.isSafeInteger(id) && id > 0) {
  const canEdit = viewer.roles.includes('admin') || viewer.roles.includes('editor');
  $<HTMLElement>('[data-history-page]').hidden = false;
  $<HTMLAnchorElement>('[data-edit]').href = `/admin/content/edit?id=${id}`;
  $<HTMLAnchorElement>('[data-preview]').href = `/admin/content/preview?id=${id}`;
  const status = $<HTMLElement>('[data-status]');
  const api = `/api/admin/content/items/${id}`;
  let entries: Entry[] = [];
  /** The two versions being compared, older first. */
  let chosen: number[] = [];

  const label = (e: Entry) => `${t(`admin.history.kind.${e.kind}`)} (${formatDateTime(new Date(e.at), tz)})`;
  const segments = (parts: Segment[] | null) =>
    parts ? parts.map((p) => (p.change === 'removed' ? el('del', { textContent: p.text }) : p.change === 'added' ? el('ins', { textContent: p.text }) : document.createTextNode(p.text))) : [];

  const compare = async () => {
    const box = $<HTMLElement>('[data-compare]');
    if (chosen.length !== 2) {
      box.hidden = true;
      $('[data-compare-title]').textContent = t('admin.history.chooseTwo');
      return;
    }
    // Older on the left.
    const [a, b] = chosen.map((x) => entries.find((e) => e.id === x)!).sort((x, y) => x.at.localeCompare(y.at) || x.id - y.id);
    const res = await fetch(`${api}/compare?before=${a!.id}&after=${b!.id}`, { credentials: 'same-origin' }).catch(() => null);
    if (!res?.ok) {
      status.textContent = t('admin.history.loadFailed');
      return;
    }
    const c = (await res.json()) as Comparison;
    $('[data-compare-title]').textContent = t('admin.history.comparing', { before: label(a!), after: label(b!) });
    box.hidden = false;
    $<HTMLElement>('[data-no-fields]').hidden = c.fields.length > 0;
    $<HTMLElement>('[data-fields-table]').hidden = c.fields.length === 0;
    $('[data-fields]').replaceChildren(...c.fields.map((f) => el('tr', {}, el('th', { scope: 'row', textContent: f.field }), el('td', {}, el('del', { textContent: f.before })), el('td', {}, el('ins', { textContent: f.after })))));
    const changes = c.blocks.filter((b) => b.change !== 'same').length;
    $<HTMLElement>('[data-no-text]').hidden = changes > 0;
    const rows: Node[] = [];
    let same: HTMLElement[] = [];
    const flush = () => {
      if (same.length > 2) rows.push(el('details', {}, el('summary', { textContent: t('admin.history.unchanged', { n: String(same.length) }) }), ...same));
      else rows.push(...same);
      same = [];
    };
    for (const block of c.blocks) {
      const kind = el('span', { className: 'kind', textContent: block.change === 'added' ? t('admin.history.added') : block.change === 'removed' ? t('admin.history.removed') : block.kind });
      const row = el(
        'div',
        { className: `row ${block.change}` },
        el('div', { className: `cell${block.before ? '' : ' empty'}` }, ...(block.before ? [kind.cloneNode(true), ...segments(block.before)] : [])),
        el('div', { className: `cell${block.after ? '' : ' empty'}` }, ...(block.after ? [kind, ...segments(block.after)] : [])),
      );
      if (block.change === 'same') same.push(row);
      else {
        flush();
        rows.push(row);
      }
    }
    flush();
    $('[data-blocks]').replaceChildren(...(changes ? rows : []));
  };

  const draw = () => {
    $('[data-versions]').replaceChildren(
      ...entries.map((e) => {
        const box = el('input', { type: 'checkbox', checked: chosen.includes(e.id), 'aria-label': `${t('admin.history.select')}: ${label(e)}` });
        box.addEventListener('change', () => {
          chosen = box.checked ? [...chosen, e.id].slice(-2) : chosen.filter((x) => x !== e.id);
          draw();
          void compare();
        });
        const actions = el('div', { className: 'row-actions' }, el('label', {}, box, t('admin.history.select')));
        const live = entries.find((x) => x.kind === 'live');
        if (live && e.id !== live.id) {
          const vsLive = el('button', { type: 'button', className: 'button', textContent: t('admin.history.compareLive') });
          vsLive.addEventListener('click', () => {
            chosen = [live.id, e.id];
            draw();
            void compare();
          });
          actions.append(vsLive);
        }
        if (canEdit && e.kind !== 'live' && e.kind !== 'working') {
          const restore = el('button', { type: 'button', className: 'button', textContent: t('admin.history.restore') });
          restore.addEventListener('click', () => void restoreVersion(e));
          actions.append(restore);
        }
        return el(
          'li',
          { className: chosen.includes(e.id) ? 'selected' : '' },
          el('div', { className: 'top' }, el('span', { className: `badge ${e.kind}`, textContent: t(`admin.history.kind.${e.kind}`) }), e.release ? el('a', { href: '/admin/releases', textContent: t('admin.history.release', { n: String(e.release.id) }) }) : ''),
          el('span', { textContent: t('admin.history.by', { who: e.by, when: formatDateTime(new Date(e.at), tz) }) }),
          ...(e.note ? [el('p', { className: 'note', textContent: `“${e.note}”` })] : []),
          actions,
        );
      }),
    );
  };

  const load = async () => {
    const res = await fetch(`${api}/history`, { credentials: 'same-origin' }).catch(() => null);
    if (!res?.ok) {
      status.textContent = t('admin.history.loadFailed');
      return;
    }
    entries = ((await res.json()) as { entries: Entry[] }).entries;
    $('[data-heading]').textContent = `${t('admin.history.page')}: ${entries[0]?.title ?? ''}`;
    // Start with what's most likely wanted: the unpublished changes against live, else the last change that went live.
    const live = entries.find((e) => e.kind === 'live');
    const working = entries.find((e) => e.kind === 'working');
    const previous = entries.find((e) => e.kind === 'published');
    chosen = live && working ? [live.id, working.id] : live && previous ? [previous.id, live.id] : [];
    draw();
    await compare();
  };

  // ---- Restore ----
  const dialog = $<HTMLDialogElement>('[data-restore-dialog]');
  const restoreVersion = async (e: Entry) => {
    $('[data-restore-title]').textContent = t('admin.history.restoreTitle', { when: formatDateTime(new Date(e.at), tz) });
    $<HTMLElement>('[data-restore-discards]').hidden = !entries.some((x) => x.kind === 'working');
    dialog.returnValue = '';
    dialog.showModal();
    await new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }));
    if (dialog.returnValue !== 'confirm') return;
    const res = await fetch(`${api}/restore`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision: e.id }) }).catch(() => null);
    if (!res?.ok) {
      const body = res ? ((await res.json().catch(() => ({}))) as { code?: string; lock?: { holder?: { name: string } } }) : {};
      status.textContent = body.code === 'LOCKED' && body.lock?.holder ? t('admin.lock.editing', { name: body.lock.holder.name, time: '' }).replace(/ If they stop.*$/, '') : (s[`admin.content.error.${body.code}`] ?? t('admin.error.generic'));
      return;
    }
    location.href = `/admin/content/edit?id=${id}&restored=1`;
  };

  await load();
}
