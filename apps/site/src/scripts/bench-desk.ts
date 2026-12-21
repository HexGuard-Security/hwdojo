import type { BenchEvent } from '@hwdojo/bench';

type Point = { x: number; y: number };
type Item = Point & { el: HTMLElement; width: number; height: number };

function arrange(items: Map<string, Item>) {
  const board = items.get('board')!;
  const meter = items.get('multimeter');
  const tools = [...items.values()].filter((item) => item !== board && item !== meter);
  const left = tools.slice(0, 2);
  const below = tools.slice(2);
  const gap = 26;
  const height = Math.max(
    board.height + (below[0] ? below[0].height + gap : 0),
    meter?.height ?? 0,
    left.reduce((sum, tool, index) => sum + tool.height + (index ? gap : 0), 0),
  );
  const leftWidth = Math.max(0, ...left.map((tool) => tool.width));
  let top = left.length === 1 ? (height - left[0]!.height) / 2 : 0;
  for (const tool of left) {
    tool.x = (leftWidth - tool.width) / 2;
    tool.y = top;
    top += tool.height + gap;
  }
  board.x = leftWidth + (items.has('usb') ? 140 : gap);
  board.y = below.length ? 0 : (height - board.height) / 2;
  if (meter) {
    meter.x = board.x + board.width + gap;
    meter.y = (height - meter.height) / 2;
  }
  below.forEach((item, i) => {
    item.x = board.x + (board.width - item.width) / 2;
    item.y = board.height + gap + i * (item.height + gap);
  });
}

/** The Uno already has a USB port. Mirror only the bytes and LED transitions emitted by its firmware. */
function usbMonitor(area: HTMLElement) {
  const cord = area.querySelector<SVGSVGElement>('[data-usb-cord]');
  if (!cord) return;
  const socket = area.querySelector('[data-usb-port]')!;
  const jack = area.querySelector('svg[data-board] .usb')!;
  const plugs = cord.querySelectorAll('[data-plug]');
  const paths = cord.querySelectorAll(':scope > path');
  function drawCable(scale: number) {
    const box = area.getBoundingClientRect();
    const source = socket.getBoundingClientRect();
    const target = jack.getBoundingClientRect();
    const x = source.right - box.left;
    const y = source.top + source.height / 2 - box.top;
    const endX = target.left - box.left;
    const endY = target.top + target.height / 2 - box.top;
    const slack = Math.max(80 * scale, Math.abs(endX - x) * 0.55);
    const bend = endX - x < 110 * scale ? 90 * scale : 0;
    for (const path of paths) {
      path.setAttribute('d', `M${x + 36 * scale} ${y} C${x + slack} ${y + bend} ${endX - slack} ${endY + bend} ${endX - 36 * scale} ${endY}`);
    }
    plugs[0]?.setAttribute('transform', `translate(${x} ${y}) scale(${-scale} ${scale})`);
    plugs[1]?.setAttribute('transform', `translate(${endX} ${endY}) scale(${scale})`);
  }

  const count = area.querySelector('[data-usb-bytes]')!;
  const trace = area.querySelector('[data-usb-trace]')!;
  const encoder = new TextEncoder();
  let bytes = 0;
  const edges: { at: number; on: boolean }[] = [];
  function handle(events: BenchEvent[]) {
    let now: number | undefined;
    for (const e of events) {
      if (e.type === 'serial' && e.port === 'usb') bytes += encoder.encode(e.text).length;
      else if (e.type === 'led' && e.id === 'L') edges.push(e);
      else continue;
      now = e.at;
    }
    if (now === undefined) return;
    count.textContent = String(bytes);
    // Ten 500 ms divisions. Retain the last state before the left edge of the display.
    const start = Math.max(0, now - 5000);
    while (edges[1] && edges[1].at <= start) edges.shift();
    const x = (ms: number) => Math.max(0, ((ms - start) * 240) / 5000).toFixed(1);
    let line = 'M0 59';
    for (const edge of edges) line += `H${x(edge.at)}V${edge.on ? 13 : 59}`;
    trace.setAttribute('d', line + `H${x(now)}`);
  }
  function reset() {
    bytes = 0;
    edges.length = 0;
    count.textContent = '0';
    trace.removeAttribute('d');
  }
  return { drawCable, handle, reset };
}

/** The board, instruments and sockets share a single plane. Only the camera and desk objects move. */
export function setUpDesk(root: HTMLElement) {
  const area = root.querySelector<HTMLElement>('[data-board-area]')!;
  const plane = root.querySelector<HTMLElement>('[data-desk-plane]')!;
  const readout = root.querySelector<HTMLElement>('[data-desk-zoom]')!;
  const monitor = usbMonitor(area);
  const items = new Map<string, Item>();
  for (const el of plane.querySelectorAll<HTMLElement>('[data-desk-item]')) {
    items.set(el.dataset.deskItem!, { el, x: 0, y: 0, width: el.offsetWidth, height: el.offsetHeight });
  }
  const camera = { x: 0, y: 0 };
  let base = 1;
  let zoom = 1;
  let scale = 1;
  let z = 0;

  function render() {
    plane.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${scale})`;
    area.style.setProperty('--mat-x', `${camera.x}px`);
    area.style.setProperty('--mat-y', `${camera.y}px`);
    area.style.setProperty('--grid', `${scale * 100}px`);
    area.style.setProperty('--dots', `${scale * 20}px`);
    readout.textContent = `${Math.round(zoom * 100)}%`;
    for (const item of items.values()) {
      item.el.style.transform = `translate(${item.x}px, ${item.y}px)`;
    }
    monitor?.drawCable(scale);
    area.dispatchEvent(new Event('desk:layout'));
  }

  function fit() {
    if (!area.clientWidth || !area.clientHeight) return;
    const all = [...items.values()];
    const x = Math.min(...all.map((item) => item.x));
    const y = Math.min(...all.map((item) => item.y));
    const width = Math.max(...all.map((item) => item.x + item.width)) - x;
    const height = Math.max(...all.map((item) => item.y + item.height)) - y;
    const note = area.hasAttribute('data-exploring') ? 0 : 28;
    base = Math.max(0.1, Math.min((area.clientWidth - 36) / width, (area.clientHeight - note - 28) / height));
    zoom = 1;
    scale = base;
    camera.x = (area.clientWidth - width * scale) / 2 - x * scale;
    camera.y = (area.clientHeight - note - height * scale) / 2 - y * scale;
    render();
  }

  function zoomAt(factor: number, x = area.clientWidth / 2, y = area.clientHeight / 2) {
    const next = Math.max(0.5, Math.min(4, zoom * factor));
    camera.x = x - ((x - camera.x) * next) / zoom;
    camera.y = y - ((y - camera.y) * next) / zoom;
    zoom = next;
    scale = base * zoom;
    area.setAttribute('data-exploring', '');
    render();
  }

  function raise(item: Item) {
    item.el.style.zIndex = String(++z);
  }
  function move(item: Item, x: number, y: number) {
    // Leave part of the grip within reach even when the board is magnified.
    item.x = Math.max((40 - camera.x) / scale - item.width, Math.min((area.clientWidth - 40 - camera.x) / scale, x));
    item.y = Math.max(-camera.y / scale, Math.min((area.clientHeight - 40 - camera.y) / scale, y));
  }
  let drag: { id: number; start: Point; origin: Point; item?: Item } | undefined;
  area.addEventListener('pointerdown', (event) => {
    if (drag || !event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    if (event.target.closest('[data-pad],[data-wire],button:not([data-grip]),[data-overlay],a,input,select')) return;
    const el = event.target.closest<HTMLElement>('[data-desk-item]');
    const item = items.get(el?.dataset.deskItem ?? '');
    if (item) raise(item);
    const { x, y } = item ?? camera;
    drag = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin: { x, y }, item };
    area.setPointerCapture(event.pointerId);
    area.setAttribute('data-moving', '');
  });
  area.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.start.x;
    const dy = event.clientY - drag.start.y;
    if (!dx && !dy) return;
    area.setAttribute('data-exploring', '');
    if (drag.item) move(drag.item, drag.origin.x + dx / scale, drag.origin.y + dy / scale);
    else {
      camera.x = drag.origin.x + dx;
      camera.y = drag.origin.y + dy;
    }
    render();
  });
  area.addEventListener('lostpointercapture', (event) => {
    if (drag?.id !== event.pointerId) return;
    drag = undefined;
    area.removeAttribute('data-moving');
  });
  area.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey || event.metaKey || drag || !area.querySelector('[data-overlay]')?.hasAttribute('hidden')) return;
      event.preventDefault();
      const box = area.getBoundingClientRect();
      zoomAt(Math.exp(-Math.max(-150, Math.min(150, event.deltaY)) * 0.002), event.clientX - box.left, event.clientY - box.top);
    },
    { passive: false },
  );
  for (const item of items.values()) {
    item.el.querySelector<HTMLElement>('[data-grip]')?.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 40 : 8;
      const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
      const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
      if (!dx && !dy) return;
      event.preventDefault();
      raise(item);
      move(item, item.x + dx / scale, item.y + dy / scale);
      render();
    });
  }

  const panels = ['steps', 'console', 'inspector'];
  const button = (id: string) => root.querySelector<HTMLButtonElement>(`[data-desk-action="${id}"]`)!;
  const visible = (id: string) => !root.hasAttribute(`data-hide-${id}`);
  function show(id: string, on: boolean) {
    root.toggleAttribute(`data-hide-${id}`, !on);
    button(id).setAttribute('aria-pressed', String(on));
    button('focus').setAttribute('aria-pressed', String(!panels.some(visible)));
  }
  let previous = [...panels];
  for (const id of panels) button(id).addEventListener('click', () => show(id, !visible(id)));
  button('focus').addEventListener('click', () => {
    const open = panels.filter(visible);
    if (open.length) previous = open;
    for (const id of panels) show(id, !open.length && previous.includes(id));
  });
  button('fit').addEventListener('click', fit);
  button('zoom-in').addEventListener('click', () => zoomAt(1.25));
  button('zoom-out').addEventListener('click', () => zoomAt(0.8));
  button('restore').addEventListener('click', () => {
    area.removeAttribute('data-exploring');
    arrange(items);
    fit();
  });
  area.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[data-inspect-tool]')) show('inspector', true);
      if (event.target.closest('[data-open-console]')) {
        show('console', true);
        root.querySelector<HTMLElement>('[data-terminal="usb"]')?.focus();
      }
    },
    true,
  );
  for (const id of ['console', 'inspector']) {
    document.querySelector(`a[href="#bench-${id}"]`)?.addEventListener('click', () => show(id, true));
  }
  // Keep the leads large enough to grab on smaller laptops. The sliders open the right panel.
  if (items.size > 2 && window.matchMedia('(max-width: 74rem)').matches) show('inspector', false);
  arrange(items);
  fit();
  new ResizeObserver(fit).observe(area);
  return {
    handle: (events: BenchEvent[]) => monitor?.handle(events),
    reset: () => monitor?.reset(),
  };
}
