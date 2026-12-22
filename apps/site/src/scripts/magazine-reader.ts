import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { fill } from './session.ts';

// Like HW101's reader, the PDF, renderer and worker load only after a member requests a page.
const issue = '/api/magazine/2027-01/issue.pdf';
const dialog = document.querySelector<HTMLDialogElement>('#magazine-reader')!;
const get = <T extends HTMLElement = HTMLButtonElement>(selector: string) => dialog.querySelector<T>(selector)!;
const stage = get<HTMLElement>('.stage');
const book = get<HTMLElement>('.book');
const chapters = get<HTMLElement>('#magazine-chapters');
const items = chapters.querySelectorAll('button');
const contents = get('[data-contents]');
const input = get<HTMLInputElement>('input');
const layout = get<HTMLSelectElement>('select');
const prev = get('[data-prev]');
const next = get('[data-next]');
const zoom = get('[data-zoom]');
const retry = get('[data-retry]');
const narrow = matchMedia('(max-width: 52rem)');
let opener: HTMLAnchorElement | undefined;
let task: PDFDocumentLoadingTask | undefined;
let doc: PDFDocumentProxy | undefined;
let generation = 0;
let busy = false;
let page = 1;
let target = 1;
let aspect = 1;
let chosenLayout = false;

function sidebar(open: boolean) {
  chapters.hidden = !open;
  contents.setAttribute('aria-expanded', String(open));
  // On phones the chapter list overlays the page. Keep focus out of the covered area.
  get<HTMLElement>('.viewer').inert = open && narrow.matches;
}

function fit() {
  if (!dialog.open || !book.childElementCount) return;
  const height = Math.max(1, Math.min(stage.clientHeight - 16, (stage.clientWidth - 12) / aspect));
  const scale = stage.classList.contains('zoomed') ? 2 : 1;
  book.style.height = height * scale + 'px';
  book.style.width = height * scale * aspect + 'px';
}
new ResizeObserver(fit).observe(stage);

function notice(text = '', failed = false) {
  get<HTMLElement>('.notice').hidden = !text;
  get<HTMLElement>('.notice p').textContent = text;
  retry.hidden = !failed;
}

function controls() {
  const ready = !!doc && !!book.childElementCount;
  input.disabled = zoom.disabled = layout.disabled = !ready;
  prev.disabled = !ready || page <= 1;
  next.disabled = !ready || page + book.childElementCount > doc!.numPages;
  for (const item of items) item.disabled = !ready || Number(item.value) > doc!.numPages;
  stage.setAttribute('aria-busy', String(busy));
}

async function renderPage(pdf: PDFDocumentProxy, n: number) {
  const sheet = await pdf.getPage(n);
  try {
    // Cap the backing store on phones, while keeping enough detail to zoom the spread.
    const height = narrow.matches ? 1800 : 2400;
    const viewport = sheet.getViewport({ scale: height / sheet.getViewport({ scale: 1 }).height });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const label = fill(dialog.dataset.page!, { n: String(n) });
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', label);
    const [, text] = await Promise.all([
      sheet.render({ canvas, viewport }).promise,
      sheet.getTextContent().then(({ items }) => items.map((item) => 'str' in item ? item.str : '').join(' ')).catch(() => ''),
    ]);
    const paragraph = document.createElement('p');
    paragraph.textContent = text;
    return { canvas, paragraph, label };
  } finally {
    sheet.cleanup();
  }
}

function handleFailure(error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  if (status === 401 || status === 403) {
    window.dispatchEvent(new Event('magazine:signout'));
    return;
  }
  notice(dialog.dataset.failure!, true);
}

// Covers stand alone. Interior spreads begin on even pages, as in the printed edition.
async function show(requested: number, animate = false) {
  if (busy || !doc || !Number.isInteger(requested) || requested < 1 || requested > doc.numPages) return;
  target = requested;
  const id = generation;
  const pdf = doc;
  const spread = layout.value === '2';
  const first = spread && requested > 1 ? requested - requested % 2 : requested;
  const paired = spread && first !== 1 && first < pdf.numPages;
  const pages = paired ? [first, first + 1] : [first];
  const forward = first > page;
  busy = true;
  controls();
  notice(dialog.dataset.loading!);
  try {
    const results = await Promise.all(pages.map((n) => renderPage(pdf, n)));
    if (generation !== id) return;
    const firstPage = results[0]!;
    page = first;
    aspect = firstPage.canvas.width / firstPage.canvas.height * pages.length;
    book.replaceChildren(...results.map(({ canvas }) => canvas));
    book.classList.toggle('spread', paired);
    fit();
    stage.scrollTo(0, 0);
    get<HTMLElement>('[data-transcript]').replaceChildren(...results.map(({ paragraph }) => paragraph));
    input.value = String(page);
    for (const item of items) {
      if (pages.includes(Number(item.value))) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    notice();
    get<HTMLElement>('[data-position]').textContent = paired
      ? fill(dialog.dataset.pages!, { first: String(page), last: String(page + 1) })
      : firstPage.label;
    if (animate && !stage.classList.contains('zoomed') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const leaf = forward ? firstPage.canvas : results.at(-1)!.canvas;
      leaf.style.transformOrigin = forward ? 'right' : 'left';
      leaf.animate([{ transform: forward ? 'rotateY(48deg)' : 'rotateY(-48deg)', opacity: .4 },
        { transform: 'rotateY(0)', opacity: 1 }], { duration: 235, easing: 'ease-out' });
    }
  } catch (error) {
    if (generation === id) handleFailure(error);
  } finally {
    if (generation === id) {
      busy = false;
      controls();
      if (layout.value !== (spread ? '2' : '1')) void show(requested);
    }
  }
}

function dispose() {
  generation++;
  void task?.destroy().catch(() => {});
  task = doc = undefined;
  book.replaceChildren();
  get<HTMLElement>('[data-transcript]').replaceChildren();
  get<HTMLElement>('[data-position]').textContent = '';
  stage.classList.remove('zoomed');
  zoom.setAttribute('aria-pressed', 'false');
  for (const item of items) item.removeAttribute('aria-current');
  busy = false;
  controls();
  notice();
}

async function load(n: number) {
  dispose();
  target = n;
  const id = generation;
  notice(dialog.dataset.opening!);
  try {
    const library = await import('pdfjs-dist');
    if (generation !== id) return;
    library.GlobalWorkerOptions.workerSrc = workerUrl;
    task = library.getDocument({ url: issue });
    const pdf = await task.promise;
    if (generation !== id) return;
    doc = pdf;
    input.max = get<HTMLElement>('[data-total]').textContent = String(pdf.numPages);
    await show(n <= pdf.numPages ? n : 1);
  } catch (error) {
    if (generation === id) handleFailure(error);
  }
}

document.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-issue-read]');
  if (!link || link.origin !== location.origin || link.pathname !== issue || dialog.open) return;
  event.preventDefault();
  opener = link;
  const n = Number(link.dataset.issueRead);
  input.value = String(Number.isInteger(n) && n > 0 ? n : 1);
  chosenLayout = false;
  layout.value = narrow.matches ? '1' : '2';
  sidebar(!narrow.matches);
  dialog.showModal();
  void load(input.valueAsNumber);
});

dialog.addEventListener('close', () => {
  if (dialog.open) return;
  if (task || busy) dispose();
  opener?.focus({ preventScroll: true });
  opener = undefined;
});
function close() {
  if (!dialog.open) return;
  dialog.close();
  // Do not leave a rendered issue or in-flight request in the back/forward cache.
  dispose();
}
window.addEventListener('pagehide', close);
window.addEventListener('magazine:signout', close);
dialog.oncancel = (event) => {
  event.preventDefault();
  close();
};
get('[data-close]').onclick = close;
contents.onclick = () => sidebar(Boolean(chapters.hidden));
for (const selector of ['.controls', '[data-zoom]']) {
  get<HTMLElement>(selector).addEventListener('focusin', () => { if (narrow.matches) sidebar(false); });
}
retry.onclick = () => {
  stage.focus();
  void load(target);
};
for (const item of items) item.onclick = () => {
  if (busy) return;
  if (narrow.matches) {
    sidebar(false);
    stage.focus();
  }
  void show(Number(item.value));
};
prev.onclick = () => void show(page - 1, true);
next.onclick = () => void show(page + book.childElementCount, true);
get<HTMLFormElement>('form').onsubmit = (event) => {
  event.preventDefault();
  if (busy) return;
  stage.focus();
  void show(input.valueAsNumber);
};
layout.onchange = () => {
  chosenLayout = true;
  void show(target);
};
narrow.addEventListener('change', () => {
  if (!dialog.open) return;
  sidebar(!narrow.matches);
  if (!chosenLayout) {
    layout.value = narrow.matches ? '1' : '2';
    void show(target);
  }
});

zoom.onclick = () => {
  const enlarged = stage.classList.toggle('zoomed');
  zoom.setAttribute('aria-pressed', String(enlarged));
  fit();
  stage.scrollTo(0, 0);
  if (enlarged) stage.focus();
};
dialog.onkeydown = (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.target as Element).matches('input, select')) return;
  if (event.target === stage && stage.classList.contains('zoomed')) return;
  const button = event.key === 'ArrowLeft' ? prev : event.key === 'ArrowRight' ? next : null;
  if (button) {
    event.preventDefault();
    button.click();
  }
};

// Native touch scrolling when enlarged, horizontal page swipes when the sheet fits.
let touch: Touch | undefined;
stage.ontouchstart = (event) => { touch = event.touches.length === 1 ? event.touches[0] : undefined; };
stage.ontouchend = (event) => {
  const start = touch;
  touch = undefined;
  const end = event.changedTouches[0];
  if (!start || !end || stage.classList.contains('zoomed')) return;
  const dx = end.clientX - start.clientX;
  if (Math.abs(dx) > Math.max(55, Math.abs(end.clientY - start.clientY) * 1.3)) (dx > 0 ? prev : next).click();
};
stage.onpointerdown = (event) => {
  if (event.pointerType !== 'mouse' || event.button !== 0 || !stage.classList.contains('zoomed')) return;
  stage.setPointerCapture(event.pointerId);
};
stage.onpointermove = (event) => {
  if (stage.hasPointerCapture(event.pointerId) && event.pointerType === 'mouse') stage.scrollBy(-event.movementX, -event.movementY);
};
