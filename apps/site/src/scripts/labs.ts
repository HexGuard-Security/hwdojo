import { normalise } from '../lib/search-text.ts';

/** Enhance the static Lab links in place. Only the URL carries state across page loads. */
function enableFilters(catalog: HTMLElement) {
  const controls = catalog.querySelector<HTMLElement>('[role="search"]')!;
  const buttons = Array.from(controls.querySelectorAll<HTMLButtonElement>('[data-filter]'));
  const query = controls.querySelector<HTMLInputElement>('input')!;
  const device = controls.querySelector<HTMLSelectElement>('[name="device"]')!;
  const time = controls.querySelector<HTMLSelectElement>('[name="time"]')!;
  const progress = controls.querySelector<HTMLSelectElement>('[name="progress"]')!;
  const clear = catalog.querySelector<HTMLButtonElement>('[data-clear]')!;
  const status = catalog.querySelector<HTMLElement>('[role="status"]')!;
  const counts = JSON.parse(status.dataset.counts!) as string[];
  const empty = catalog.querySelector<HTMLElement>('[data-empty]')!;
  const labs = Array.from(catalog.querySelectorAll<HTMLElement>('[data-lab]'), (item) => ({
    item, terms: normalise(item.dataset.terms!), minutes: Number(item.dataset.minutes),
  }));
  let access = '';

  function filter() {
    const words = normalise(query.value).trim().split(/\s+/);
    const state = progress.disabled ? '' : progress.value;
    let matches = 0;
    for (const { item, terms, minutes } of labs) {
      item.hidden = Boolean(
        (access && item.dataset.access !== access) ||
        (state && (item.dataset.progress ?? 'not-started') !== state) ||
        (device.value && item.dataset.board !== device.value) ||
        (time.value && minutes > Number(time.value)) ||
        !words.every((word) => terms.includes(word))
      );
      if (!item.hidden) matches++;
    }
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.filter === access));
    empty.hidden = matches > 0;
    clear.hidden = !(state || access || device.value || time.value || query.value);
    status.textContent = clear.hidden ? '' : counts[matches]!;
  }

  function update() {
    filter();
    const url = new URL(location.href);
    for (const [key, value] of Object.entries({ access, progress: progress.disabled ? '' : progress.value, device: device.value, time: time.value, q: query.value })) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== location.href) history.replaceState(history.state, '', url);
  }

  function restore() {
    const params = new URLSearchParams(location.search);
    query.value = (params.get('q') ?? '').slice(0, query.maxLength);
    access = buttons.find((b) => b.dataset.filter === params.get('access'))?.dataset.filter ?? '';
    for (const select of [device, time, progress]) {
      select.value = params.get(select.name) ?? '';
      if (select.selectedIndex < 0) select.selectedIndex = 0;
    }
    filter();
  }

  for (const button of buttons) {
    button.addEventListener('click', () => {
      access = button.dataset.filter!;
      update();
    });
  }
  controls.addEventListener('input', update);
  progress.addEventListener('progressready', filter);
  clear.addEventListener('click', () => {
    access = progress.value = query.value = device.value = time.value = '';
    update();
    query.focus();
  });
  window.addEventListener('popstate', restore);
  restore();
  controls.hidden = false;
}

const catalog = document.querySelector<HTMLElement>('[data-catalog]');
if (catalog) enableFilters(catalog);
