import { fill, messages } from './session.ts';

/**
 * The Publish… dialog (spec #139, tickets #144 and #145), shared by the Content list and the editor:
 * a production-build check first (errors block, warnings don't), a Path's Draft Lessons offered to
 * go with it, an optional note, then the Publish itself.
 */
interface Check {
  errors: string[];
  warnings: string[];
  companions: { id: number; title: string; url: string }[];
}
export interface Publishable {
  id: number;
  title: string;
}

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

  const runCheck = async () => {
    if (!current) return;
    const at = current;
    go.disabled = true;
    $<HTMLElement>('[data-publish-checking]').hidden = false;
    for (const sel of ['[data-publish-errors]', '[data-publish-warnings]', '[data-publish-clear]']) $<HTMLElement>(sel).hidden = true;
    const res = await post(`/items/${at.item.id}/check`, { with: [...at.with] });
    if (current !== at) return;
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
    const comp = $<HTMLElement>('[data-publish-companions]');
    const ticked = [...at.with].map((id) => opts.known(id) ?? check.companions.find((c) => c.id === id)).filter((c): c is Publishable => Boolean(c));
    const unique = [...new Map([...check.companions, ...ticked].map((c) => [c.id, c])).values()];
    comp.hidden = unique.length === 0;
    comp.querySelector('div')!.replaceChildren(
      ...unique.map((c) => {
        const box: HTMLInputElement = document.createElement('input');
        box.type = 'checkbox';
        box.id = `with-${c.id}`;
        box.checked = at.with.has(c.id);
        box.addEventListener('change', () => {
          if (box.checked) at.with.add(c.id);
          else at.with.delete(c.id);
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
    const at = current;
    const note = $<HTMLInputElement>('[data-publish-note]').value.trim();
    go.disabled = true;
    const res = await post(`/items/${at.item.id}/publish`, { with: [...at.with], ...(note ? { note } : {}) });
    if (!res.ok) {
      const code = ((await res.json().catch(() => ({}))) as { code?: string }).code ?? '';
      if (code === 'CHECKS_FAILED') return void runCheck();
      dialog.close();
      await opts.done(s[`admin.content.error.${code}`] ?? t('admin.error.generic'), false);
      return;
    }
    dialog.close();
    await opts.done(t('admin.content.published', { title: at.item.title }), true);
  });
  dialog.addEventListener('close', () => (current = null));

  return async (item: Publishable) => {
    current = { item, with: new Set() };
    $('[data-publish-title]').textContent = t('admin.content.publishTitle', { title: item.title });
    $<HTMLInputElement>('[data-publish-note]').value = '';
    dialog.showModal();
    await runCheck();
  };
}
