/** Save only article slugs, on this browser. Articles and their links work without scripts or storage. */
const key = 'hwdojo.articles.saved.v1';
function savedSlugs() {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(data)) return new Set(data.filter((s): s is string => typeof s === 'string'));
  } catch { /* Private storage can be unavailable. */ }
  return new Set<string>();
}

const buttons = document.querySelectorAll<HTMLButtonElement>('[data-save-article]');
const message = document.querySelector<HTMLElement>('[data-save-message]');
let saved = savedSlugs();
function showSaves() {
  for (const button of buttons) {
    button.hidden = false;
    button.setAttribute('aria-pressed', String(saved.has(button.dataset.saveArticle!)));
  }
}

function library(root: HTMLElement) {
  const search = root.querySelector<HTMLInputElement>('[data-article-search]')!;
  const sort = root.querySelector<HTMLSelectElement>('[data-article-sort]')!;
  const dropdown = root.querySelector<HTMLSelectElement>('[data-topic-select]')!;
  const savedFilter = root.querySelector<HTMLButtonElement>('[data-saved-filter]')!;
  const savedCount = root.querySelector<HTMLElement>('[data-saved-count]')!;
  const topics = [...root.querySelectorAll<HTMLButtonElement>('[data-topic-filter]')];
  const empty = root.querySelector<HTMLElement>('[data-article-empty]')!;
  const reset = root.querySelector<HTMLButtonElement>('[data-article-reset]')!;
  const status = root.querySelector<HTMLElement>('[data-counts]')!;
  const counts = JSON.parse(status.dataset.counts!) as string[];
  const cards = [...root.querySelectorAll<HTMLElement>('[data-article-card]')];
  const rack = cards[0]!.parentElement!;
  const controls = root.querySelector<HTMLElement>('.controls')!;
  const pick = root.querySelector<HTMLElement>('.featured')!;
  const text = cards.map((card) => [card.dataset.author, card.dataset.articleCard?.replaceAll('-', ' '),
    ...[...card.querySelectorAll('h2, .summary, .topic')].map((el) => el.textContent)].join(' ').toLowerCase());
  const params = new URL(location.href).searchParams;
  search.value = (params.get('q') ?? '').slice(0, search.maxLength);
  let topic = topics.find((t) => t.dataset.topicFilter === params.get('topic'))?.dataset.topicFilter ?? '';
  let onlySaved = params.get('saved') === '1';
  if (params.get('sort') === 'shortest') sort.value = 'shortest';
  for (const el of root.querySelectorAll<HTMLElement>('[data-library-controls]')) el.hidden = false;
  let layout = '';
  function display() {
    const query = search.value.toLowerCase().trim().split(/\s+/);
    const featured = !topic && !query[0] && !onlySaved && sort.value === 'newest';
    const order = featured ? 'featured' : sort.value;
    if (layout !== order) {
      // Keep keyboard order identical to the visual order. Don't move buttons while saving.
      layout = order;
      pick.classList.toggle('featured', featured);
      const ordered = [...cards];
      if (sort.value === 'shortest') ordered.sort((a, b) => Number(a.dataset.minutes) - Number(b.dataset.minutes));
      rack.append(...ordered);
      if (featured) rack.insertBefore(pick, controls);
    }
    let count = 0;
    let savedHere = 0;
    for (const [i, card] of cards.entries()) {
      const has = saved.has(card.dataset.articleCard!);
      if (has) savedHere++;
      card.hidden = (onlySaved && !has) || (!!topic && topic !== card.dataset.topic) || !query.every((word) => text[i]!.includes(word));
      if (!card.hidden) count++;
    }
    for (const btn of topics) btn.setAttribute('aria-pressed', String(btn.dataset.topicFilter === topic));
    dropdown.value = topic;
    savedFilter.setAttribute('aria-pressed', String(onlySaved));
    savedCount.textContent = String(savedHere);
    empty.hidden = count > 0;
    const noSaves = onlySaved && !savedHere;
    empty.querySelector<HTMLElement>('[data-no-saves]')!.hidden = !noSaves;
    empty.querySelector<HTMLElement>('[data-nothing]')!.hidden = noSaves;
    status.textContent = counts[count - 1] ?? empty.querySelector<HTMLElement>(noSaves ? '[data-no-saves] h2' : '[data-nothing]')!.textContent;
  }
  function update() {
    display();
    const url = new URL(location.href);
    for (const [name, value] of Object.entries({ q: search.value.trim(), topic, saved: onlySaved ? '1' : '', sort: sort.value === 'newest' ? '' : sort.value })) {
      if (value) url.searchParams.set(name, value);
      else url.searchParams.delete(name);
    }
    if (url.href !== location.href) history.replaceState(history.state, '', url);
  }
  search.addEventListener('input', update);
  sort.addEventListener('change', update);
  dropdown.addEventListener('change', () => {
    topic = dropdown.value;
    update();
  });
  for (const btn of topics) btn.addEventListener('click', () => {
    topic = btn.dataset.topicFilter!;
    update();
  });
  savedFilter.addEventListener('click', () => {
    onlySaved = !onlySaved;
    update();
  });
  reset.addEventListener('click', () => {
    topic = '';
    search.value = '';
    sort.value = 'newest';
    onlySaved = false;
    update();
    search.focus();
  });
  return display;
}

const list = document.querySelector<HTMLElement>('[data-article-library]');
const render = list && list.querySelector('[data-article-card]') ? library(list) : undefined;
const refresh = () => {
  saved = savedSlugs();
  showSaves();
  render?.();
};
for (const button of buttons) button.addEventListener('click', () => {
  const slug = button.dataset.saveArticle!;
  const next = savedSlugs();
  if (next.has(slug)) next.delete(slug);
  else next.add(slug);
  try {
    localStorage.setItem(key, JSON.stringify([...next]));
    if (message) message.hidden = true;
  } catch {
    if (message) {
      message.hidden = false;
      message.textContent = button.dataset.saveError!;
    }
    return;
  }
  refresh();
  if (button.closest('[hidden]')) list?.querySelector<HTMLButtonElement>('[data-saved-filter]')?.focus();
});
window.addEventListener('pageshow', refresh);
window.addEventListener('storage', refresh);
refresh();

export {};
