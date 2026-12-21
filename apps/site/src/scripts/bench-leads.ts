import type { BenchCommand } from '@hwdojo/bench';

type Point = { x: number; y: number };
type Contact = Point & { pad: SVGGElement; radius: number };

const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string> = {}) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
};

/** Build the cable once. Both ends are measured in viewport pixels, including desk pan and zoom. */
function createLead(handle: HTMLButtonElement, socket: Element, key: string) {
  const colour = handle.dataset.colour ?? 'var(--wire)';
  const tip = handle.querySelector('[data-tip]') ?? handle;
  const instrument = handle.closest('[data-instrument]') ?? handle;
  const group = svg('g', { 'data-wire': key, 'stroke-linecap': 'round', fill: 'none' });
  const shadow = svg('path', { stroke: '#06121c', opacity: '.7' });
  const jacket = svg('path', { stroke: colour });
  const shine = svg('path', { stroke: '#ffffff', opacity: '.3', transform: 'translate(0 -0.65)' });
  // The metal point is at (0, 0). The insulated grip extends back towards the instrument.
  const clip = svg('g');
  // Only the insulated grip receives pointer input. The copper under the
  // contact and all wires remain transparent to taps on the board.
  const grip = svg('rect', {
    x: '-4',
    y: '-29',
    width: '8',
    height: '20',
    rx: '2.5',
    fill: colour,
    stroke: '#121b24',
    'data-wire-grip': key,
    'pointer-events': 'all',
    cursor: 'grab',
  });
  clip.append(
    svg('line', { y2: '-14', stroke: '#15242b', 'stroke-width': '4' }),
    svg('line', { y2: '-14', stroke: '#e3eef3', 'stroke-width': '2' }),
    grip,
    svg('rect', { x: '-6', y: '-17', width: '12', height: '4', rx: '1.5', fill: colour, stroke: '#121b24' }),
    svg('line', { x1: '-2', x2: '-2', y1: '-26', y2: '-20', stroke: '#fff', opacity: '.6', 'stroke-width': '1.5' }),
    svg('circle', { r: '3', fill: colour, stroke: '#f3fafc', 'stroke-width': '1.4' }),
  );
  group.append(shadow, jacket, shine, clip);

  const measure = () => ({
    port: socket.getBoundingClientRect(),
    probe: tip.getBoundingClientRect(),
    body: instrument.getBoundingClientRect(),
  });
  function draw(box: DOMRect, { port, probe, body }: ReturnType<typeof measure>, destination: Point | undefined, dragging: boolean) {
    const a = { x: port.left + port.width / 2 - box.left, y: port.top + port.height / 2 - box.top };
    let b = { x: probe.left + probe.width / 2 - box.left, y: probe.top + 1 - box.top };
    let d: string;
    if (destination) {
      const x = destination.x - box.left;
      const y = destination.y - box.top;
      // When the board is directly above the tool, bow the cable around
      // the nearest edge instead of doubling back through its display.
      const offset = port.left + port.width / 2 - body.left;
      const edge = offset < body.width / 2 ? -offset - 18 : body.width - offset + 18;
      const above = Math.min(1, Math.max(0, (a.y - y) / 85));
      const bend = 1.55 * edge * above * Math.max(0, 1 - Math.abs(a.x - x) / Math.max(1, body.width));
      const tilt = Math.atan2(a.x - x + bend, 120 + Math.abs(y - a.y)) * 0.58;
      const scale = Math.min(1.65, Math.max(0.65, probe.height / 40));
      clip.setAttribute('transform', `translate(${x} ${y}) rotate(${(tilt * 180) / Math.PI}) scale(${scale})`);
      b = { x: x + 28 * scale * Math.sin(tilt), y: y - 28 * scale * Math.cos(tilt) };
      const slack = Math.min(135, 28 + Math.hypot(b.x - a.x, b.y - a.y) * 0.28);
      d = `M${a.x} ${a.y} C${a.x + bend} ${a.y + slack}, ${b.x + bend + slack * Math.sin(tilt)} ${b.y - slack * 0.72}, ${b.x} ${b.y}`;
    } else {
      const mid = (a.y + b.y) / 2;
      d = `M${a.x} ${a.y} C${a.x} ${mid}, ${b.x} ${mid}, ${b.x} ${b.y}`;
    }
    group.dataset.state = dragging ? 'dragging' : destination ? 'attached' : 'parked';
    group.setAttribute('opacity', destination || handle.dataset.selected === 'true' ? '1' : '.8');
    clip.setAttribute('display', destination ? 'inline' : 'none');
    const width = destination ? 3.5 : 2.3;
    shadow.setAttribute('stroke-width', String(width + 1.8));
    jacket.setAttribute('stroke-width', String(width));
    shine.setAttribute('stroke-width', String(width * 0.28));
    for (const path of [shadow, jacket, shine]) path.setAttribute('d', d);
  }
  return { key, handle, group, grip, measure, draw };
}

/** Drag to connect, or choose a lead then activate a pad. Only a worker event changes the wiring. */
export function setUpLeads(wiring: ReadonlyMap<string, string | null>, pads: SVGGElement[], send: (command: BenchCommand) => void) {
  const desk = document.querySelector<HTMLElement>('[data-board-area]');
  const wires = document.querySelector<SVGSVGElement>('[data-wires]');
  const sockets = new Map([...document.querySelectorAll<SVGElement>('[data-socket]')].map((el) => [el.dataset.socket, el]));
  const leads = [...document.querySelectorAll<HTMLButtonElement>('[data-lead-handle]')].map((handle) => {
    const key = handle.dataset.leadHandle ?? '';
    const lead = createLead(handle, sockets.get(key) ?? handle, key);
    wires?.append(lead.group);
    return lead;
  });
  type Lead = (typeof leads)[number];
  let selected: Lead | null = null;
  let drag: { lead: Lead; id: number; start: Point; point?: Point } | null = null;
  const contacts = pads.map((pad) => ({ pad, copper: pad.querySelector('.pad-copper') ?? pad.querySelector('circle') ?? pad }));
  const targets = (): Contact[] =>
    contacts.map(({ pad, copper }) => {
      const rect = copper.getBoundingClientRect();
      return { pad, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, radius: rect.width / 2 };
    });
  const nearest = (point: Point, candidates: Contact[]) => {
    let closest: Contact | undefined;
    let distance = Infinity;
    for (const target of candidates) {
      const d = Math.hypot(target.x - point.x, target.y - point.y);
      if (target.radius && d < distance && d <= Math.max(14, target.radius + 8)) {
        closest = target;
        distance = d;
      }
    }
    return closest;
  };
  const redraw = () => {
    if (!wires) return;
    // Read all transformed geometry first. Interleaving reads and SVG edits can
    // otherwise cause a synchronous layout for every wire on each pointer move.
    const box = wires.getBoundingClientRect();
    const candidates = targets();
    const geometry = leads.map((lead) => ({ lead, bounds: lead.handle.offsetWidth ? lead.measure() : null }));
    const snapped = drag?.point ? nearest(drag.point, candidates) : undefined;
    for (const pad of pads) pad.dataset.drop = String(snapped?.pad === pad);
    for (const { lead, bounds } of geometry) {
      if (!bounds) {
        lead.group.remove();
        continue;
      }
      if (!lead.group.isConnected) wires.append(lead.group);
      const point = drag?.lead === lead ? drag.point : undefined;
      const pad = wiring.get(lead.key);
      lead.draw(box, bounds, point ? (snapped ?? point) : candidates.find((target) => target.pad.dataset.pad === pad), Boolean(point));
    }
  };
  const choose = (lead: Lead | null) => {
    selected = lead;
    for (const { handle } of leads) {
      handle.dataset.selected = String(lead?.handle === handle);
      handle.setAttribute('aria-pressed', handle.dataset.selected);
    }
    if (lead) wires?.append(lead.group); // Keep the active probe above crossing wires.
  };
  const cancel = () => {
    const pointer = drag;
    drag = null;
    if (pointer?.lead.handle.hasPointerCapture(pointer.id)) pointer.lead.handle.releasePointerCapture(pointer.id);
    choose(null);
    redraw();
  };
  const connect = (pad?: SVGGElement, toggle = false) => {
    const current = selected && wiring.get(selected.key);
    const [tool, lead] = selected?.key.split(':') ?? [];
    cancel();
    if (tool && lead && pad?.dataset.pad) send({ type: 'attach', tool, lead, pad: toggle && current === pad.dataset.pad ? null : pad.dataset.pad });
  };
  for (const lead of leads) {
    const { handle } = lead;
    let moved = false;
    const start = (e: PointerEvent) => {
      if (!wires || drag || !e.isPrimary || e.button !== 0) return;
      e.stopPropagation();
      moved = false;
      // Capture on the stationary button even when starting at the clip:
      // bringing the SVG group to the front would release capture on it.
      handle.setPointerCapture(e.pointerId);
      drag = { lead, id: e.pointerId, start: { x: e.clientX, y: e.clientY } };
    };
    handle.addEventListener('pointerdown', start);
    lead.grip.addEventListener('pointerdown', start);
    handle.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      if (!moved) {
        if (Math.hypot(e.clientX - drag.start.x, e.clientY - drag.start.y) < 4) return;
        moved = true;
        choose(lead);
      }
      drag.point = { x: e.clientX, y: e.clientY };
      redraw();
    });
    handle.addEventListener('pointerup', (e) => {
      if (drag?.id !== e.pointerId) return;
      drag = null;
      if (moved) connect(nearest({ x: e.clientX, y: e.clientY }, targets())?.pad);
    });
    const interrupt = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) cancel();
    };
    handle.addEventListener('pointercancel', interrupt);
    handle.addEventListener('lostpointercapture', interrupt);
    handle.addEventListener('click', (e) => {
      if (moved && e.detail) return; // Ignore the click synthesized after drag-and-drop.
      choose(selected === lead ? null : lead);
      redraw();
      if (selected && !e.detail) {
        const pad = pads.find((p) => p.dataset.pad === wiring.get(lead.key)) ?? pads.find((p) => p.tabIndex === 0);
        pad?.focus();
      }
    });
  }
  for (const pad of pads) {
    pad.addEventListener('click', () => {
      if (selected) connect(pad, true);
    });
    pad.addEventListener('keydown', (e) => {
      if (selected && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        selected.handle.focus();
        connect(pad, true);
      }
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (drag || selected)) {
      if (pads.some((pad) => pad === document.activeElement)) selected?.handle.focus();
      cancel();
    }
  });
  desk?.addEventListener('desk:layout', redraw);
  window.addEventListener('resize', redraw);
  if (desk && typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(redraw);
    observer.observe(desk);
    for (const el of desk.querySelectorAll('[data-board], [data-dock], [data-lead-handle]')) observer.observe(el);
  }
  cancel();
  return { redraw, cancel };
}
