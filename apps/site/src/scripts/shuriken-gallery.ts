function gallery(root: HTMLElement) {
  const choices = root.querySelector<HTMLElement>('.choices')!;
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('[data-board-view]')];
  const views = [...root.querySelectorAll<HTMLPictureElement>('[data-view]')];
  const expand = root.querySelector<HTMLButtonElement>('[data-board-expand]')!;
  const dialog = root.querySelector<HTMLDialogElement>('[data-board-dialog]')!;
  const canvas = dialog.querySelector<HTMLElement>('.canvas')!;
  const zoom = dialog.querySelector<HTMLButtonElement>('[data-zoom]')!;
  const label = dialog.querySelector<HTMLElement>('[data-view-name]')!;
  let index = 0;

  function scale(enlarged: boolean) {
    canvas.classList.toggle('zoomed', enlarged);
    zoom.querySelector('span')!.textContent = enlarged ? zoom.dataset.fit! : zoom.dataset.enlarge!;
    canvas.scrollTo((canvas.scrollWidth - canvas.clientWidth) / 2, (canvas.scrollHeight - canvas.clientHeight) / 2);
  }
  function display() {
    const original = views[index]!.querySelector('img')!;
    // Use the 960px source regardless of the thumbnail selected by the browser.
    const image = new Image();
    image.width = Number(original.getAttribute('width'));
    image.height = Number(original.getAttribute('height'));
    image.src = original.src;
    image.alt = original.alt;
    label.textContent = views[index]!.dataset.label!;
    canvas.replaceChildren(image);
    scale(false);
  }
  function show(i: number) {
    index = (i + views.length) % views.length;
    buttons.forEach((button, at) => {
      button.setAttribute('aria-pressed', String(index === at));
      views[at]!.hidden = index !== at;
    });
    root.querySelector<HTMLElement>('.caption .name')!.textContent = views[index]!.dataset.label!;
    for (const counter of root.querySelectorAll<HTMLElement>('.number')) {
      counter.textContent = String(index + 1).padStart(2, '0') + ' / ' + String(views.length).padStart(2, '0');
    }
    if (dialog.open) display();
  }
  for (const [i, button] of buttons.entries()) button.addEventListener('click', () => show(i));
  function navigate(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target === canvas && canvas.classList.contains('zoomed')) return;
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    show(index + step);
    if (!dialog.open) buttons[index]!.focus();
  }
  choices.addEventListener('keydown', navigate);
  dialog.addEventListener('keydown', navigate);
  expand.addEventListener('click', () => {
    dialog.showModal();
    display();
  });
  for (const view of views) view.addEventListener('click', () => expand.click());
  dialog.querySelector('[data-previous]')!.addEventListener('click', () => show(index - 1));
  dialog.querySelector('[data-next-view]')!.addEventListener('click', () => show(index + 1));
  const toggle = () => scale(!canvas.classList.contains('zoomed'));
  zoom.addEventListener('click', toggle);
  canvas.addEventListener('click', toggle);
  dialog.querySelector('[data-close]')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    canvas.replaceChildren();
    expand.focus({ preventScroll: true });
  });
  choices.hidden = false;
  expand.hidden = false;
  show(0);
}

for (const root of document.querySelectorAll<HTMLElement>('[data-board-gallery]')) gallery(root);
export {};
