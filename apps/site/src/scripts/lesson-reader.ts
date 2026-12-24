import { saveSection } from './lesson-place.ts';
import { currentUser } from './session.ts';

/** Local reading controls only. Lesson completion stays with the saved checkpoint or Mark as Done. */
function readerControls(article: HTMLElement) {
  const shell = article.closest<HTMLElement>('.reader-shell')!;
  const focus = shell.querySelector<HTMLButtonElement>('[data-focus-mode]')!;
  const meter = shell.querySelector<HTMLProgressElement>('[data-reading-progress]')!;
  const menu = article.querySelector<HTMLDetailsElement>('[data-section-menu]')!;
  const toc = shell.querySelector<HTMLElement>('[data-toc]')!;
  const sections = Array.from(toc.querySelectorAll('a'), (link) => ({
    link, target: document.getElementById(decodeURIComponent(link.hash.slice(1))),
  }));
  const end = article.querySelector<HTMLElement>('[data-lesson-progress]')!;
  let active: HTMLAnchorElement | undefined;
  if (location.pathname.startsWith('/paths/') && sections.length) {
    void currentUser().then((user) => {
      if (!user) return;
      const remember = () => saveSection(user.id, location.pathname, window.scrollY > 80 ? active?.hash : undefined);
      window.addEventListener('pagehide', remember);
      document.addEventListener('visibilitychange', () => { if (document.hidden) remember(); });
    });
  }
  let railWidth = 0;
  let frame = 0;
  function update() {
    frame = 0;
    const top = article.getBoundingClientRect().top;
    const bottom = end.getBoundingClientRect().top;
    const height = window.innerHeight;
    const length = Math.max(1, bottom - top - height + 80);
    meter.value = window.scrollY <= 1 ? 0 : Math.min(100, Math.max(0, Math.round((80 - top) * 100 / length)));
    let current: HTMLAnchorElement | undefined = sections[0]?.link;
    for (const { link, target } of sections) {
      if (target && target.getBoundingClientRect().top <= 165) current = link;
    }
    if (bottom <= height && window.scrollY + height >= document.documentElement.scrollHeight - 2) current = sections.at(-1)?.link;
    if (active === current && toc.clientWidth === railWidth) return;
    railWidth = toc.clientWidth;
    active?.removeAttribute('aria-current');
    active = current;
    if (active) {
      active.setAttribute('aria-current', 'true');
      const box = active.getBoundingClientRect();
      const bounds = toc.getBoundingClientRect();
      if (box.top < bounds.top || box.bottom > bounds.bottom) toc.scrollTop += box.top - bounds.top - bounds.height / 3;
    }
  }
  const schedule = () => { frame ||= requestAnimationFrame(update); };
  const scrollables = article.querySelectorAll<HTMLElement>('.reading table, .reading pre');
  const resize = () => {
    for (const block of scrollables) {
      // Only introduce a tab stop where the keyboard needs to scroll the block.
      if (block.scrollWidth > block.clientWidth) block.tabIndex = 0;
      else block.removeAttribute('tabindex');
    }
    schedule();
  };
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', resize);
  new ResizeObserver(resize).observe(article);
  meter.hidden = false;
  update();

  function focusMode(enabled: boolean) {
    const anchor = Array.from(article.querySelectorAll<HTMLElement>('.reading > *, [data-lesson-meter], [data-lesson-progress]'))
      .find((node) => node.getBoundingClientRect().bottom > 76);
    const before = anchor?.getBoundingClientRect().top;
    shell.toggleAttribute('data-focused', enabled);
    focus.setAttribute('aria-pressed', String(enabled));
    if (anchor && before !== undefined && window.scrollY > 100) {
      window.scrollBy(0, anchor.getBoundingClientRect().top - before);
    }
    schedule();
  }
  focus.hidden = false;
  focus.addEventListener('click', () => focusMode(!shell.hasAttribute('data-focused')));
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (menu.open && menu.contains(document.activeElement)) {
      menu.open = false;
      menu.querySelector('summary')?.focus();
    } else if (shell.hasAttribute('data-focused')) {
      focusMode(false);
    }
  });
  for (const link of menu.querySelectorAll('a')) link.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const target = document.getElementById(decodeURIComponent(link.hash.slice(1)));
    if (!target) return;
    menu.open = false;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    // Let native hash navigation update the URL and browser history after the disclosure closes.
  });

  const side = shell.querySelector<HTMLElement>('.sidebar');
  const here = side?.querySelector<HTMLAnchorElement>('[aria-current="page"]');
  if (side && here && here.offsetTop + here.offsetHeight > side.clientHeight) side.scrollTop = here.offsetTop - side.clientHeight / 2;
}

/** Original alt text and caption survive enlargement. No HTML is copied from the authored lesson. */
function figures(article: HTMLElement, dialog: HTMLDialogElement) {
  const template = document.querySelector<HTMLTemplateElement>('#enlarge-button')!;
  const canvas = dialog.querySelector<HTMLElement>('.figure-canvas')!;
  const closer = dialog.querySelector<HTMLButtonElement>('[data-close-figure]')!;
  const smaller = dialog.querySelector<HTMLButtonElement>('[data-zoom-out]')!;
  const larger = dialog.querySelector<HTMLButtonElement>('[data-zoom-in]')!;
  const fit = dialog.querySelector<HTMLButtonElement>('[data-zoom-fit]')!;
  let trigger: HTMLButtonElement | undefined;
  let zoom = 1;
  function scale(to: number) {
    const image = canvas.querySelector('img');
    if (!image) return;
    zoom = Math.max(1, Math.min(4, to));
    image.toggleAttribute('data-enlarged', zoom > 1);
    image.style.width = zoom === 1 ? '' : `${zoom * 100}%`;
    smaller.disabled = zoom === 1;
    larger.disabled = zoom === 4;
    canvas.scrollTo((canvas.scrollWidth - canvas.clientWidth) / 2, (canvas.scrollHeight - canvas.clientHeight) / 2);
  }
  smaller.addEventListener('click', () => scale(zoom / 2));
  larger.addEventListener('click', () => scale(zoom * 2));
  fit.addEventListener('click', () => scale(1));
  closer.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    canvas.replaceChildren();
    trigger?.focus({ preventScroll: true });
  });

  for (const [i, figure] of article.querySelectorAll('figure').entries()) {
    const image = figure.querySelector('img');
    if (!image) continue;
    const button = template.content.firstElementChild!.cloneNode(true) as HTMLButtonElement;
    const number = String(i + 1);
    const label = dialog.dataset.figureLabel!.replace('{number}', number);
    figure.dataset.figureLabel = label;
    button.setAttribute('aria-label', button.getAttribute('aria-label')!.replace('{number}', number));
    figure.insertBefore(button, figure.querySelector('figcaption'));
    button.addEventListener('click', () => {
      trigger = button;
      dialog.querySelector('#figure-title')!.textContent = label;
      dialog.querySelector('[data-figure-caption]')!.textContent = figure.querySelector('figcaption')?.textContent ?? '';
      const copy = image.cloneNode(false) as HTMLImageElement;
      copy.removeAttribute('id');
      delete copy.dataset.zoomable;
      copy.loading = 'eager';
      copy.sizes = '100vw';
      canvas.replaceChildren(copy);
      dialog.showModal();
      scale(1);
      closer.focus();
    });
    if (!image.closest('a')) {
      image.dataset.zoomable = '';
      image.addEventListener('click', () => button.click());
    }
  }
}

const article = document.querySelector<HTMLElement>('[data-reader]');
if (article) {
  readerControls(article);
  const dialog = document.querySelector<HTMLDialogElement>('[data-figure-dialog]');
  if (dialog) figures(article, dialog);
}
