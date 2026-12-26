import { normalise } from '../lib/search-text.ts';

/** Native disclosures remain usable without JS. Search can reveal a matching lesson inside a closed module. */
function enableSearch(root: HTMLElement) {
  const tools = root.querySelector<HTMLElement>('[data-tools]')!;
  const search = tools.querySelector<HTMLInputElement>('[data-path-search]')!;
  const clear = tools.querySelector<HTMLButtonElement>('[data-search-clear]')!;
  const toggle = tools.querySelector<HTMLButtonElement>('[data-expand]');
  const found = tools.querySelector<HTMLElement>('[data-found]')!;
  const counts = JSON.parse(found.dataset.counts!) as string[];
  const empty = root.querySelector<HTMLElement>('[data-no-matches]')!;
  const paths = Array.from(root.querySelectorAll<HTMLElement>('[data-roadmap-path]'), (card) => {
    const modules = Array.from(card.querySelectorAll<HTMLDetailsElement>('[data-roadmap-module]'));
    const terms = [card.querySelector('h2')?.textContent, card.querySelector('.description')?.textContent, ...modules.map((m) => m.dataset.terms)];
    return { card, modules, terms: normalise(terms.join(' ')) };
  });
  let visible: HTMLDetailsElement[] = [];
  let original: Set<HTMLDetailsElement> | undefined;
  function sync() {
    if (!toggle) return;
    toggle.hidden = !visible.length;
    toggle.toggleAttribute('data-expanded', visible.every((m) => m.open));
  }

  function filter() {
    const words = normalise(search.value).trim().split(/\s+/).filter(Boolean);
    if (words.length && !original) original = new Set(visible.filter((m) => m.open));
    let matches = 0;
    visible = [];
    for (const { card, terms, modules } of paths) {
      card.hidden = !words.every((word) => terms.includes(word));
      if (card.hidden) continue;
      matches++;
      visible.push(...modules);
      if (original) {
        for (const m of modules) {
          m.open = words.length ? words.every((word) => normalise(m.dataset.terms!).includes(word)) : original.has(m);
        }
      }
    }
    if (!words.length) original = undefined;
    tools.toggleAttribute('data-filtered', words.length > 0);
    found.textContent = words.length ? counts[matches]! : '';
    empty.hidden = matches > 0;
    clear.hidden = !search.value;
    sync();
  }

  toggle?.addEventListener('click', () => {
    const open = !visible.every((m) => m.open);
    for (const module of visible) module.open = open;
    sync();
  });
  for (const { modules } of paths) for (const module of modules) module.addEventListener('toggle', sync);
  search.addEventListener('input', filter);
  clear.addEventListener('click', () => {
    search.value = '';
    filter();
    search.focus();
  });
  tools.querySelector<HTMLElement>('[role="search"]')!.hidden = false;
  filter();
}

const root = document.querySelector<HTMLElement>('[data-roadmap]');
if (root?.querySelector('[data-tools]')) enableSearch(root);
