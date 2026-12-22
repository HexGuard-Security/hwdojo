import type { LabPage } from '@hwdojo/content';
import type { DojoItem } from '../lib/dojo.ts';
import { fill } from './session.ts';

type Progress = Pick<DojoItem, 'kind' | 'slug' | 'state' | 'met' | 'accessible' | 'updatedAt'>;
type Preview = Pick<LabPage, 'slug' | 'title' | 'url' | 'benchUrl' | 'steps' | 'access' | 'minutes' | 'tools'> & {
  board: string; boardName: string; mcu: string; time: string; count: string; equipment: string; usb: boolean;
};
type Kit = {
  labs: Preview[];
  labels: Record<'start' | 'resume' | 'review' | 'first' | 'next' | 'finish' | 'pending' | 'complete' | 'revisit' | 'met', string>;
};

export function renderWorkbench(root: HTMLElement, items: readonly Progress[], hasPass: boolean) {
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const { labs, labels } = JSON.parse(get('[data-kit]').textContent!) as Kit;
  const progress = new Map(items.filter((item) => item.kind === 'lab').map((item) => [item.slug, item]));
  const picker = get<HTMLSelectElement>('[data-bench-picker]');
  // Resume the latest unfinished bench, then offer new labs and reviews.
  const available = labs.filter((lab) => (lab.access === 'free' || hasPass) && progress.get(lab.slug)?.accessible !== false);
  const order = (lab: Preview) => {
    const item = progress.get(lab.slug);
    return item ? (item.state === 'in-progress' ? 0 : 3) : (lab.slug === 'blink-serial' ? 1 : 2);
  };
  const time = (lab: Preview) => Date.parse(progress.get(lab.slug)?.updatedAt ?? '') || 0;
  available.sort((a, b) => order(a) - order(b) || time(b) - time(a) || a.minutes - b.minutes);
  const selected = picker.dataset.chosen;
  picker.replaceChildren(...available.map((lab) => new Option(lab.title, lab.slug)));
  picker.onchange = null;
  root.hidden = !available.length;
  if (root.hidden) return;
  picker.closest('label')!.hidden = available.length < 2;
  if (selected && available.some((lab) => lab.slug === selected)) picker.value = selected;
  else delete picker.dataset.chosen;

  function display() {
    const lab = available[picker.selectedIndex]!;
    const item = progress.get(lab.slug);
    const complete = item?.state === 'complete';
    const met = new Set(item?.met);
    const next = lab.steps.find((step) => !met.has(step.slug));
    const count = lab.steps.filter((step) => met.has(step.slug)).length;

    for (const el of root.querySelectorAll<HTMLElement>('[data-model]')) el.hidden = el.dataset.model !== lab.board;
    for (const el of root.querySelectorAll<HTMLElement>('[data-instrument]')) el.hidden = !lab.tools.includes(el.dataset.instrument!);
    const monitor = root.querySelector<HTMLElement>('[data-monitor]');
    if (monitor) monitor.hidden = !lab.usb;
    get('[data-board-name]').textContent = lab.boardName;
    get('[data-mcu]').textContent = lab.mcu;
    get('[data-equipment]').textContent = lab.equipment;
    get('[data-bench-title]').textContent = lab.title;
    get('[data-time]').textContent = lab.time;
    root.toggleAttribute('data-complete', complete);
    get('[data-bench-progress]').textContent = complete ? labels.complete : item
      ? fill(labels.met, { n: String(count), total: String(lab.steps.length) }) : lab.count;
    get('[data-segments]').replaceChildren(...lab.steps.map((step) => {
      const segment = document.createElement('i');
      segment.classList.toggle('met', met.has(step.slug));
      return segment;
    }));
    // Meeting every step is still short of the server's verified completion.
    get('[data-step-label]').textContent = complete ? '' : !next ? labels.finish : item ? labels.next : labels.first;
    get('[data-step-title]').textContent = complete ? labels.revisit : next?.title ?? labels.pending;
    const action = get<HTMLAnchorElement>('[data-bench-action]');
    action.href = item && !complete ? lab.benchUrl + '#resume' : lab.benchUrl;
    action.querySelector('span')!.textContent = complete ? labels.review : item ? labels.resume : labels.start;
    get<HTMLAnchorElement>('[data-bench-overview]').href = lab.url;
  }

  picker.onchange = () => {
    picker.dataset.chosen = picker.value;
    display();
  };
  display();
}
