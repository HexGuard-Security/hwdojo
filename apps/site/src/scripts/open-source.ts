/** The open-source notices page: search, licence filter, Show More, and each licence in a dialog. */
const msg = JSON.parse(document.getElementById('notices-messages')?.textContent ?? '{}') as Record<string, string>;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
const list = document.querySelector<HTMLElement>('[data-notices]');
const items = [...(list?.querySelectorAll<HTMLLIElement>('li') ?? [])];
const page = Number(list?.dataset.page ?? 48);
const search = document.querySelector<HTMLInputElement>('[data-notice-search]');
const shownEl = document.querySelector<HTMLElement>('[data-notice-shown]');
const none = document.querySelector<HTMLElement>('[data-notice-none]');
const more = document.querySelector<HTMLElement>('[data-notice-more]');
let limit = page;

const draw = () => {
  const q = (search?.value ?? '').trim().toLowerCase();
  const licence = document.querySelector<HTMLInputElement>('input[name="licence"]:checked')?.value ?? '';
  const matching = items.filter((li) => (!q || li.dataset.name?.includes(q)) && (!licence || li.dataset.licence === licence));
  for (const li of items) li.hidden = true;
  matching.slice(0, limit).forEach((li) => (li.hidden = false));
  if (shownEl) shownEl.textContent = fill(msg['notices.shown'] ?? '', { shown: Math.min(limit, matching.length), total: matching.length });
  if (none) none.hidden = matching.length > 0;
  if (more) more.hidden = matching.length <= limit;
};
document.querySelector<HTMLElement>('[data-notice-tools]')?.removeAttribute('hidden');
search?.addEventListener('input', () => ((limit = page), draw()));
for (const r of document.querySelectorAll<HTMLInputElement>('input[name="licence"]')) r.addEventListener('change', () => ((limit = page), draw()));
more?.querySelector('button')?.addEventListener('click', () => ((limit += page), draw()));
draw();

// A card opens its licence in a dialog, fetched from the same text file the link points to.
const dialog = document.querySelector<HTMLDialogElement>('[data-notice-dialog]');
const title = document.querySelector<HTMLElement>('[data-notice-title]');
const text = document.querySelector<HTMLElement>('[data-notice-text]');
const raw = document.querySelector<HTMLAnchorElement>('[data-notice-raw]');
let latestRequest = 0;
list?.addEventListener('click', async (e) => {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('[data-notice-open]');
  if (!a || !dialog || !text || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  if (title) title.textContent = a.dataset.title ?? '';
  if (raw) raw.href = a.href;
  text.textContent = msg['notices.loading'] ?? '';
  dialog.showModal();
  const request = ++latestRequest;
  const licence = await fetch(a.href)
    .then((res) => (res.ok ? res.text() : null))
    .catch(() => null);
  if (!dialog.open || request !== latestRequest) return;
  text.textContent = licence ?? msg['notices.failed'] ?? '';
  text.scrollTop = 0;
});
document.querySelector('[data-notice-close]')?.addEventListener('click', () => dialog?.close());
dialog?.addEventListener('click', (e) => {
  if (e.target === dialog) dialog.close();
});
