import { formatDateTime } from '@hwdojo/shared/format';
import { fill, messages } from './session.ts';

/**
 * The Publish… dialog (spec #139, tickets #144, #145 and #150), shared by the Content list and the
 * editor: a production-build check first (errors block, warnings don't), a Path's Draft Lessons
 * offered to go with it, an optional note, then Publish now or at a date and time.
 */
interface Check {
  errors: string[];
  warnings: string[];
  companions: { id: number; title: string; url: string }[];
  /** Labs (#152): Learners partway through, who keep their progress. */
  partway?: { title: string; learners: number }[];
}
export interface Publishable {
  id: number;
  title: string;
  /** Already scheduled: the dialog opens on that time, to change it. */
  scheduledAt?: string | null;
}

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
/** A Date as a datetime-local field's value, in the viewer's time zone. */
const localValue = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const post = (path: string, body: unknown) =>
  fetch(`/api/admin/content${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/**
 * Wires the dialog in the page; `known` names items the viewer already ticked to go along.
 * `done` hears the outcome as a sentence for the page's status line.
 */
export function publishDialog(opts: { known(id: number): Publishable | undefined; done(message: string, ok: boolean): void | Promise<void> }) {
  const dialog = $<HTMLDialogElement>('[data-publish-dialog]');
  const go = $<HTMLButtonElement>('[data-publish-go]');
  let current: { item: Publishable; with: Set<number> } | null = null;
  const at = $<HTMLInputElement>('[data-publish-at]');
  const atError = $<HTMLElement>('[data-publish-at-error]');
  const when = () => document.querySelector<HTMLInputElement>('[data-when]:checked')?.value ?? 'now';
  const showWhen = () => {
    const later = when() === 'at';
    $<HTMLElement>('[data-at-row]').hidden = !later;
    go.textContent = t(later ? 'admin.content.scheduleGo' : 'admin.content.publishNow');
    atError.textContent = '';
  };
  for (const r of document.querySelectorAll<HTMLInputElement>('[data-when]')) r.addEventListener('change', showWhen);
  at.addEventListener('input', () => (atError.textContent = ''));

  const runCheck = async () => {
    if (!current) return;
    const run = current;
    go.disabled = true;
    $<HTMLElement>('[data-publish-checking]').hidden = false;
    for (const sel of ['[data-publish-errors]', '[data-publish-warnings]', '[data-publish-clear]', '[data-publish-partway]']) $<HTMLElement>(sel).hidden = true;
    const res = await post(`/items/${run.item.id}/check`, { with: [...run.with] });
    if (current !== run) return;
    const check = res.ok ? ((await res.json()) as Check) : { errors: [t('admin.error.generic')], warnings: [], companions: [] };
    $<HTMLElement>('[data-publish-checking]').hidden = true;
    const list = (sel: string, lines: string[]) => {
      const box = $<HTMLElement>(sel);
      box.hidden = lines.length === 0;
      box.querySelector('ul')!.replaceChildren(...lines.map((l) => Object.assign(document.createElement('li'), { textContent: l })));
    };
    list('[data-publish-errors]', check.errors);
    list('[data-publish-warnings]', check.warnings);
    $<HTMLElement>('[data-publish-clear]').hidden = check.errors.length + check.warnings.length > 0;
    const partway = $<HTMLElement>('[data-publish-partway]');
    const lines = (check.partway ?? []).filter((p) => p.learners > 0).map((p) => t(p.learners === 1 ? 'admin.publish.partway1' : 'admin.publish.partway', { n: String(p.learners), title: p.title }));
    partway.hidden = lines.length === 0;
    partway.textContent = lines.join(' ');
    const comp = $<HTMLElement>('[data-publish-companions]');
    const ticked = [...run.with].map((id) => opts.known(id) ?? check.companions.find((c) => c.id === id)).filter((c): c is Publishable => Boolean(c));
    const unique = [...new Map([...check.companions, ...ticked].map((c) => [c.id, c])).values()];
    comp.hidden = unique.length === 0;
    comp.querySelector('div')!.replaceChildren(
      ...unique.map((c) => {
        const box: HTMLInputElement = document.createElement('input');
        box.type = 'checkbox';
        box.id = `with-${c.id}`;
        box.checked = run.with.has(c.id);
        box.addEventListener('change', () => {
          if (box.checked) run.with.add(c.id);
          else run.with.delete(c.id);
          void runCheck();
        });
        const label = document.createElement('label');
        label.htmlFor = `with-${c.id}`;
        label.textContent = ` ${c.title}`;
        const row: HTMLDivElement = document.createElement('div');
        row.append(box, label);
        return row;
      }),
    );
    go.disabled = check.errors.length > 0;
  };

  go.addEventListener('click', async (e) => {
    e.preventDefault();
    if (!current) return;
    const item = current;
    const note = $<HTMLInputElement>('[data-publish-note]').value.trim();
    const later = when() === 'at';
    // A datetime-local value is read in the viewer's time zone.
    const time = later && at.value ? new Date(at.value) : null;
    if (later && (!time || Number.isNaN(time.getTime()) || time.getTime() <= Date.now())) {
      atError.textContent = t('admin.content.whenMissing');
      at.focus();
      return;
    }
    go.disabled = true;
    const body = { with: [...item.with], ...(note ? { note } : {}), ...(time ? { at: time.toISOString() } : {}) };
    const res = await post(`/items/${item.item.id}/${time ? 'schedule' : 'publish'}`, body);
    if (!res.ok) {
      const code = ((await res.json().catch(() => ({}))) as { code?: string }).code ?? '';
      if (code === 'CHECKS_FAILED') return void runCheck();
      if (time && (code === 'NOT_IN_FUTURE' || code === 'TOO_FAR')) {
        atError.textContent = t(`admin.content.error.${code}`);
        go.disabled = false;
        return;
      }
      dialog.close();
      await opts.done(s[`admin.content.error.${code}`] ?? t('admin.error.generic'), false);
      return;
    }
    dialog.close();
    await opts.done(time ? t('admin.content.scheduled', { title: item.item.title, when: formatDateTime(time, tz) }) : t('admin.content.published', { title: item.item.title }), true);
  });
  dialog.addEventListener('close', () => (current = null));

  return async (item: Publishable) => {
    current = { item, with: new Set() };
    $('[data-publish-title]').textContent = t('admin.content.publishTitle', { title: item.title });
    $<HTMLInputElement>('[data-publish-note]').value = '';
    const now = new Date();
    at.min = localValue(now);
    at.value = item.scheduledAt ? localValue(new Date(item.scheduledAt)) : '';
    $('[data-publish-at-hint]').textContent = t('admin.content.whenHint', { zone: tz });
    $<HTMLInputElement>(item.scheduledAt ? '#when-at' : '#when-now').checked = true;
    showWhen();
    dialog.showModal();
    await runCheck();
  };
}
