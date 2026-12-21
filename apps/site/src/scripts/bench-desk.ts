import type { BenchEvent } from '@hwdojo/bench';

import { setUpWindows } from './bench-windows.ts';

type Point = { x: number; y: number };
type Item = Point & { el: HTMLElement; width: number; height: number };

function arrange(items: Map<string, Item>) {
  const board = items.get('board')!;
  const meter = items.get('multimeter');
  const tools = [...items.values()].filter((item) => item !== board && item !== meter);
  const left = tools.slice(0, 2);
  const below = tools.slice(2);
  const gap = 84;
  const rowGap = 32;
  const height = Math.max(
    board.height + (below[0] ? below[0].height + rowGap : 0),
    meter?.height ?? 0,
    left.reduce((sum, tool, index) => sum + tool.height + (index ? rowGap : 0), 0),
  );
  const leftWidth = Math.max(0, ...left.map((tool) => tool.width));
  let top = left.length === 1 ? (height - left[0]!.height) / 2 : 0;
  for (const tool of left) {
    tool.x = (leftWidth - tool.width) / 2;
    tool.y = top;
    top += tool.height + rowGap;
  }
  board.x = leftWidth + (items.has('usb') ? 166 : gap);
  board.y = below.length ? 0 : (height - board.height) / 2;
  if (meter) {
    meter.x = board.x + board.width + gap;
    meter.y = (height - meter.height) / 2;
  }
  below.forEach((item, i) => {
    item.x = board.x + (board.width - item.width) / 2;
    item.y = board.height + rowGap + i * (item.height + rowGap);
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
    // Size the moulded plugs to the actual ports, including at close-up zoom.
    const a = source.height / 38;
    const b = target.height / 44;
    const slack = Math.max(80 * scale, Math.abs(endX - x) * 0.57);
    const bend = endX - x < 110 * scale ? 90 * scale : 0;
    for (const path of paths) {
      path.setAttribute('d', `M${x + 36 * a} ${y} C${x + slack} ${y + bend} ${endX - slack} ${endY + bend} ${endX - 36 * b} ${endY}`);
    }
    plugs[0]?.setAttribute('transform', `translate(${x} ${y}) scale(${-a} ${a})`);
    plugs[1]?.setAttribute('transform', `translate(${endX} ${endY}) scale(${b})`);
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

// Each toolbar takes one Tab stop regardless of how many tools are available.
// Return focus to the last used command when coming back from a device.
function setUpToolbar(bar: HTMLElement) {
  const buttons = [...bar.querySelectorAll('button')];
  const vertical = bar.getAttribute('aria-orientation') === 'vertical';
  const next = vertical ? 'ArrowDown' : 'ArrowRight';
  const previous = vertical ? 'ArrowUp' : 'ArrowLeft';
  function select(button: HTMLButtonElement) {
    for (const option of buttons) option.tabIndex = option === button ? 0 : -1;
  }
  select(buttons[0]!);
  for (const [index, button] of buttons.entries()) {
    button.addEventListener('focus', () => select(button));
    button.addEventListener('keydown', (event) => {
      const i = event.key === next ? index + 1 : event.key === previous ? index - 1
        : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : null;
      if (i === null) return;
      event.preventDefault();
      buttons[(i + buttons.length) % buttons.length]?.focus({ preventScroll: true });
    });
  }
}

/** The board, instruments and sockets share a single plane. Only the camera and desk objects move. */
export function setUpDesk(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>('[data-desk-toolbar]').forEach(setUpToolbar);
  const area = root.querySelector<HTMLElement>('[data-board-area]')!;
  const plane = root.querySelector<HTMLElement>('[data-desk-plane]')!;
  const readout = root.querySelector<HTMLElement>('[data-desk-zoom]')!;
  const monitor = usbMonitor(area);
  const target = plane.querySelector<SVGSVGElement>('svg[data-board]')!;
  const inspect = root.querySelector<HTMLButtonElement>('[data-desk-action="inspect"]')!;
  let overview: (Point & { zoom: number }) | undefined;
  let activityTimer: number | undefined;

  function power(on: boolean) {
    window.clearTimeout(activityTimer);
    target.dataset.powered = String(on);
    target.dataset.serialActive = 'false';
    target.dataset.halted = 'false';
  }
  function handle(events: BenchEvent[]) {
    monitor?.handle(events);
    let active = false;
    for (const e of events) {
      if (e.type === 'booted' || e.type === 'error') {
        power(e.type === 'booted');
        active = false;
      } else if (e.type === 'debug') {
        target.dataset.halted = String(e.halted);
      } else if (e.type === 'serial' && (e.port === 'usb' || e.port === 'uart-adapter') && e.text) {
        active = true;
      }
    }
    // Coalesce individual characters into a single activity indication per burst.
    if (active && target.dataset.powered === 'true') {
      target.dataset.serialActive = 'true';
      window.clearTimeout(activityTimer);
      activityTimer = window.setTimeout(() => {
        target.dataset.serialActive = 'false';
      }, 360);
    }
  }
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
    plane.style.setProperty('--grip-size', `${Math.min(38, Math.max(26, 26 / scale))}px`);
    area.style.setProperty('--mat-x', `${camera.x}px`);
    area.style.setProperty('--mat-y', `${camera.y}px`);
    area.style.setProperty('--grid', `${scale * 100}px`);
    area.style.setProperty('--dots', `${scale * 20}px`);
    inspect.setAttribute('aria-pressed', String(Boolean(overview)));
    readout.textContent = `${Math.round(zoom * 100)}%`;
    for (const item of items.values()) {
      item.el.style.transform = `translate(${item.x}px, ${item.y}px)`;
    }
    monitor?.drawCable(scale);
    area.dispatchEvent(new Event('desk:layout'));
  }

  // Aim between the connection strip and the floating terminal on first load.
  // Windows can then move independently without disturbing the mat.
  function workspace() {
    const top = root.hasAttribute('data-immersive') ? 16 : 80;
    const lower = ['console', 'flag'].map((name) => document.getElementById(`bench-${name}`)!);
    const bottom = Math.max(16, ...lower.map((win) => (win.hidden ? 0 : Math.min(area.clientHeight * 0.32, win.offsetHeight + 24))));
    const palette = root.querySelector<HTMLElement>('[data-palette]');
    const left = palette ? palette.offsetLeft + palette.offsetWidth + 12 : 0;
    return { top, left, width: area.clientWidth - left, height: Math.max(140, area.clientHeight - top - bottom) };
  }

  function fit() {
    if (!area.clientWidth || !area.clientHeight) return;
    overview = undefined;
    const all = [...items.values()];
    const x = Math.min(...all.map((item) => item.x));
    const y = Math.min(...all.map((item) => item.y));
    const width = Math.max(...all.map((item) => item.x + item.width)) - x;
    const height = Math.max(...all.map((item) => item.y + item.height)) - y;
    const view = workspace();
    // Use one scale for every model. Leave working room on a large mat instead of
    // stretching the kit to the edges, particularly for the two-device USB lab.
    const natural = Math.min(1.42, Math.max(0.82, area.clientHeight / 940));
    base = Math.max(0.1, Math.min(natural, (view.width - 48) / (width + 24), (view.height - 20) / height));
    zoom = 1;
    scale = base;
    camera.x = view.left + (view.width - width * scale) / 2 - x * scale;
    camera.y = view.top + (view.height - height * scale) / 2 - y * scale;
    render();
  }

  // Try the clear space beside each existing object. Prefer positions that
  // fit at the current zoom, then those that need the least extra mat.
  function findSpace(item: Item, drop?: Point) {
    const others = [...items.values()].filter((other) => other !== item);
    const view = workspace();
    const gap = 24;
    const left = Math.min(...others.map((o) => o.x));
    const right = Math.max(...others.map((o) => o.x + o.width));
    const top = Math.min(...others.map((o) => o.y));
    const bottom = Math.max(...others.map((o) => o.y + o.height));
    const board = items.get('board')!;
    const centre = board.x + board.width / 2;
    const goal = drop
      ? { x: (drop.x - camera.x) / scale - item.width / 2, y: (drop.y - camera.y) / scale - item.height / 2 }
      : { x: centre - item.width / 2, y: (top + bottom - item.height) / 2 };
    const xs = [goal.x], ys = [goal.y];
    for (const o of others) {
      xs.push(o.x - gap - item.width, o.x, o.x + o.width + gap, o.x + o.width - item.width);
      ys.push(o.y - gap - item.height, o.y, o.y + o.height + gap, o.y + o.height - item.height);
    }
    let best = Infinity;
    for (const x of xs) for (const y of ys) {
      if (others.some((o) => x < o.x + o.width + gap && x + item.width + gap > o.x && y < o.y + o.height + gap && y + item.height + gap > o.y)) continue;
      const width = Math.max(right, x + item.width) - Math.min(left, x);
      const height = Math.max(bottom, y + item.height) - Math.min(top, y);
      const size = Math.max(width / view.width, height / view.height);
      const distance = Math.hypot(x - goal.x, y - goal.y);
      const offset = Math.abs((Math.max(right, x + item.width) + Math.min(left, x)) / 2 - centre);
      const score = drop ? distance : size * 6500 + distance + offset * 2;
      if (score < best) {
        best = score;
        item.x = x;
        item.y = y;
      }
    }
  }

  function restoreLayout() {
    // The lesson's positions stay the same with or without extra tools.
    const extra = [...items].filter(([, item]) => item.el.dataset.extra === 'true');
    for (const [id] of extra) items.delete(id);
    arrange(items);
    for (const [id, item] of extra) {
      findSpace(item);
      items.set(id, item);
    }
    fit();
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
  let drag: { moved?: boolean; id: number; start: Point; origin: Point; item?: Item } | undefined;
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
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    area.setAttribute('data-exploring', '');
    if (drag.item) move(drag.item, drag.origin.x + dx / scale, drag.origin.y + dy / scale);
    else {
      camera.x = drag.origin.x + dx;
      camera.y = drag.origin.y + dy;
    }
    render();
  });
  area.addEventListener('pointerup', (event) => {
    if (!drag || drag.id !== event.pointerId || drag.moved || !drag.item) return;
    const el = drag.item.el;
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    if (hit?.closest('[data-grip]')) return;
    if (el.dataset.instrument === 'uart-adapter') {
      el.querySelector<HTMLButtonElement>('[data-open-port]')?.click();
    } else if (el.dataset.instrument) {
      el.querySelector<HTMLButtonElement>('[data-inspect-tool]')?.click();
    } else if (el.dataset.deskItem === 'usb') {
      el.querySelector<HTMLButtonElement>('[data-open-console]')?.click();
    }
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
  plane.addEventListener('keydown', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('[data-grip]')) return;
    const item = items.get(event.target.closest<HTMLElement>('[data-desk-item]')?.dataset.deskItem ?? '');
    if (!item) return;
    const step = event.shiftKey ? 40 : 8;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    raise(item);
    move(item, item.x + dx / scale, item.y + dy / scale);
    render();
  });

  const windows = setUpWindows(root);
  const button = (id: string) => root.querySelector<HTMLButtonElement>(`[data-desk-action="${id}"]`)!;
  // A close-up changes only the camera. The previous framing, positions and wiring survive.
  inspect.addEventListener('click', () => {
    if (overview) {
      camera.x = overview.x;
      camera.y = overview.y;
      zoom = overview.zoom;
      overview = undefined;
    } else {
      overview = { ...camera, zoom };
      const item = items.get('board')!;
      raise(item);
      const view = workspace();
      zoom = Math.min(4, (view.width - 48) / item.width / base, (view.height - 16) / item.height / base);
      camera.x = view.left + view.width / 2 - (item.x + item.width / 2) * base * zoom;
      camera.y = view.top + view.height / 2 - (item.y + item.height / 2) * base * zoom;
    }
    scale = base * zoom;
    area.setAttribute('data-exploring', '');
    render();
  });
  button('fit').addEventListener('click', fit);
  button('zoom-in').addEventListener('click', () => zoomAt(1.25));
  button('zoom-out').addEventListener('click', () => zoomAt(0.8));
  button('restore').addEventListener('click', () => {
    area.removeAttribute('data-exploring');
    windows.restore();
    restoreLayout();
  });
  restoreLayout();
  new ResizeObserver(fit).observe(area);
  // The loading overlay conceals the windows until the firmware is ready.
  new MutationObserver(fit).observe(area.querySelector('[data-overlay]')!, { attributes: true, attributeFilter: ['hidden'] });
  return {
    handle,
    place(el: HTMLElement, drop?: Point) {
      const id = el.dataset.instrument!;
      el.dataset.deskItem = id;
      el.hidden = false;
      const item = { el, x: 0, y: 0, width: el.offsetWidth, height: el.offsetHeight };
      findSpace(item, drop);
      items.set(id, item);
      raise(item);
      const view = workspace();
      const x = camera.x + item.x * scale;
      const y = camera.y + item.y * scale;
      if (overview || x < view.left || y < view.top || x + item.width * scale > area.clientWidth || y + item.height * scale > view.top + view.height) fit();
      else render();
    },
    remove(el: HTMLElement) {
      const id = el.dataset.instrument!;
      items.delete(id);
      el.hidden = true;
      delete el.dataset.deskItem;
      windows.forget(id);
      render();
    },
    reset() {
      power(false);
      monitor?.reset();
    },
  };
}
