import type { BenchCommand, BenchEvent, Measurements } from '@hwdojo/bench';

/**
 * The Tool side of the Bench page: lead menus and dragging, wires, pads with
 * roving focus, the inspector's segments, the multimeter readout and the logic
 * analyzer's capture. Talks to the Worker only through commands and events.
 */
export interface ToolStrings {
  [key: string]: string;
}

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');

export function setUpTools(opts: {
  send(command: BenchCommand): void;
  announce(text: string): void;
  strings: ToolStrings;
  toolNames: Record<string, string>;
}): { handle(events: BenchEvent[]): void; reset(): void } {
  const { send, announce, strings, toolNames } = opts;
  const t = (k: string, v: Record<string, string> = {}) => fill(strings[k] ?? k, v);
  const wiring = new Map<string, string | null>(); // "tool:lead" -> pad
  const boardArea = document.querySelector<HTMLElement>('[data-board-area]');
  const wires = document.querySelector<SVGSVGElement>('[data-wires]');
  const statusList = document.querySelector<HTMLElement>('[data-status-list]');
  const pads = [...document.querySelectorAll<SVGGElement>('[data-pad]')];

  // ---- Segments (UART / Probe / Flash): a tablist with arrow keys. ----
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-tool-panels] [role="tab"]')];
  const select = (tab: HTMLButtonElement) => {
    for (const other of tabs) {
      const on = other === tab;
      other.setAttribute('aria-selected', String(on));
      other.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(other.getAttribute('aria-controls') ?? '');
      if (panel) panel.hidden = !on;
    }
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (e) => {
      const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
      if (next === null) return;
      e.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length];
      if (target) {
        select(target);
        target.focus();
      }
    });
  });

  // ---- Lead menus and the baud setting: the keyboard path to everything. ----
  for (const menu of document.querySelectorAll<HTMLSelectElement>('select[data-lead]')) {
    menu.addEventListener('change', () => {
      const [tool, lead] = (menu.dataset.lead ?? '').split(':');
      if (tool && lead) send({ type: 'attach', tool, lead, pad: menu.value || null });
    });
  }
  for (const menu of document.querySelectorAll<HTMLSelectElement>('select[data-setting]')) {
    menu.addEventListener('change', () => {
      const [tool, key] = (menu.dataset.setting ?? '').split(':');
      if (tool && key) send({ type: 'set', tool, key, value: Number(menu.value) });
    });
  }
  document.querySelector('[data-capture]')?.addEventListener('click', () => send({ type: 'capture', tool: 'logic-analyzer' }));
  // The CAN adapter's buttons, likewise.
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-can]')) {
    button.addEventListener('click', () => send({ type: 'tool-input', tool: 'can-adapter', text: button.dataset.can ?? '' }));
  }
  // The I2C adapter's buttons type the same commands as its console.
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-i2c]')) {
    button.addEventListener('click', () => send({ type: 'tool-input', tool: 'i2c-adapter', text: button.dataset.i2c ?? '' }));
  }

  // ---- Dragging a lead handle onto a pad. ----
  let dragLine: SVGPathElement | null = null;
  let activePointer: number | null = null;
  const deskMeter = document.querySelector<SVGTextElement>('[data-desk-meter]');
  const centre = (el: Element) => {
    const r = el.getBoundingClientRect();
    const box = wires?.getBoundingClientRect();
    return { x: r.left + r.width / 2 - (box?.left ?? 0), y: r.top + r.height / 2 - (box?.top ?? 0) };
  };
  const padAt = (x: number, y: number) => document.elementsFromPoint(x, y).map((el) => el.closest<SVGGElement>('[data-pad]')).find(Boolean) ?? null;
  const tip = (handle: Element) => {
    const probe = handle.querySelector('[data-tip]');
    const point = centre(probe ?? handle);
    if (probe) point.y -= probe.getBoundingClientRect().height / 2 - 2;
    return point;
  };
  const cable = (handle: Element) => {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('stroke', handle.getAttribute('data-colour') ?? 'var(--wire)');
    return path;
  };
  const route = (path: SVGPathElement, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const bend = Math.min(110, Math.max(18, Math.abs(a.y - b.y) * .48));
    path.setAttribute('d', `M${a.x} ${a.y} C${a.x} ${a.y - bend}, ${b.x} ${b.y + bend}, ${b.x} ${b.y}`);
  };
  const cancelDrag = () => {
    dragLine?.remove();
    dragLine = null;
    activePointer = null;
    for (const p of pads) p.dataset.drop = 'false';
  };
  for (const handle of document.querySelectorAll<HTMLButtonElement>('[data-lead-handle]')) {
    handle.addEventListener('pointerdown', (e) => {
      if (!wires || activePointer !== null || e.button !== 0) return;
      handle.setPointerCapture(e.pointerId);
      activePointer = e.pointerId;
      const from = tip(handle);
      dragLine = cable(handle);
      dragLine.setAttribute('d', `M${from.x} ${from.y}`);
      dragLine.classList.add('dragging');
      wires.append(dragLine);
    });
    handle.addEventListener('pointermove', (e) => {
      if (!dragLine || e.pointerId !== activePointer || !wires) return;
      const box = wires.getBoundingClientRect();
      const pad = padAt(e.clientX, e.clientY);
      route(dragLine, tip(handle), pad ? centre(pad) : { x: e.clientX - box.left, y: e.clientY - box.top });
      for (const p of pads) p.dataset.drop = String(p === pad);
    });
    handle.addEventListener('lostpointercapture', (e) => {
      if (e.pointerId === activePointer) cancelDrag();
    });
    handle.addEventListener('pointercancel', (e) => {
      if (e.pointerId === activePointer) cancelDrag();
    });
    handle.addEventListener('pointerup', (e) => {
      if (e.pointerId !== activePointer) return;
      cancelDrag();
      const pad = padAt(e.clientX, e.clientY);
      const [tool, lead] = (handle.dataset.leadHandle ?? '').split(':');
      if (pad && tool && lead) send({ type: 'attach', tool, lead, pad: pad.dataset.pad ?? null });
    });
  }

  // ---- Pads: one tab stop, arrow keys between them, labels that name their connections. ----
  pads.forEach((pad, i) => {
    pad.addEventListener('keydown', (e) => {
      const next = ['ArrowRight', 'ArrowDown'].includes(e.key) ? i + 1 : ['ArrowLeft', 'ArrowUp'].includes(e.key) ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? pads.length - 1 : null;
      if (next === null) return;
      e.preventDefault();
      const target = pads[(next + pads.length) % pads.length];
      for (const p of pads) p.tabIndex = p === target ? 0 : -1;
      target?.focus();
    });
  });

  const leadName = (key: string) => {
    const [tool, lead] = key.split(':');
    return `${toolNames[tool ?? ''] ?? tool} ${lead}`;
  };

  const redraw = () => {
    if (!wires) return;
    for (const line of wires.querySelectorAll('path:not(.dragging), circle')) line.remove();
    for (const [key, pad] of wiring) {
      const handle = document.querySelector(`[data-lead-handle="${key}"]`);
      const target = pads.find((p) => p.dataset.pad === pad);
      if (!handle || !target) continue;
      const a = tip(handle);
      const b = centre(target);
      const line = cable(handle);
      route(line, a, b);
      const contact = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      contact.setAttribute('cx', String(b.x));
      contact.setAttribute('cy', String(b.y));
      contact.setAttribute('r', '4');
      contact.setAttribute('fill', handle.getAttribute('data-colour') ?? 'var(--wire)');
      contact.setAttribute('stroke', '#e3e9ed');
      contact.setAttribute('stroke-width', '1.5');
      wires.append(line, contact);
    }
  };
  window.addEventListener('resize', redraw);
  if (boardArea && typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(redraw);
    observer.observe(boardArea);
    for (const el of boardArea.querySelectorAll('[data-board], [data-dock], [data-lead-handle]')) observer.observe(el);
  }

  const refreshWiring = () => {
    for (const pad of pads) {
      const id = pad.dataset.pad ?? '';
      const leads = [...wiring].filter(([, p]) => p === id).map(([k]) => leadName(k));
      pad.dataset.connected = String(leads.length > 0);
      pad.setAttribute(
        'aria-label',
        t('tools.padLabel', { pad: id, connections: leads.length ? t('tools.padConnected', { leads: leads.join(', ') }) : t('tools.padFree') }),
      );
    }
    for (const handle of document.querySelectorAll<HTMLElement>('[data-lead-handle]')) {
      handle.dataset.attached = String(Boolean(wiring.get(handle.dataset.leadHandle ?? '')));
    }
    // Mirror wiring into the menus (drag-and-drop changes them too), but never the menu the Learner is in:
    // a confirmation for an earlier choice would otherwise overwrite the one they just made.
    for (const menu of document.querySelectorAll<HTMLSelectElement>('select[data-lead]')) {
      if (menu !== document.activeElement) menu.value = wiring.get(menu.dataset.lead ?? '') ?? '';
    }
    if (statusList) {
      for (const li of statusList.querySelectorAll('[data-status-wire]')) li.remove();
      for (const [key, pad] of wiring) {
        if (!pad) continue;
        const li = document.createElement('li');
        li.dataset.statusWire = key;
        const [tool, lead] = key.split(':');
        li.textContent = t('tools.wired', { tool: toolNames[tool ?? ''] ?? '', lead: lead ?? '', pad });
        statusList.append(li);
      }
    }
    redraw();
  };

  // ---- Logic analyzer: waveform, measurements table, edge-by-edge readout. ----
  let edges: { us: number; level: 0 | 1 }[] = [];
  let cursor = -1;
  const readout = document.querySelector<HTMLElement>('[data-edge-readout]');
  const cursorLine = document.querySelector<SVGLineElement>('[data-cursor]');
  let duration = 1;
  const step = (delta: number) => {
    if (!edges.length) return;
    cursor = Math.max(0, Math.min(edges.length - 1, cursor + delta));
    const e = edges[cursor];
    if (!e) return;
    const width = cursor > 0 ? (e.us - (edges[cursor - 1]?.us ?? 0)).toFixed(2) : '—';
    if (readout) {
      readout.textContent = t('tools.edgeReadout', {
        n: String(cursor + 1),
        total: String(edges.length),
        direction: t(e.level === 1 ? 'tools.rising' : 'tools.falling'),
        us: e.us.toFixed(2),
        width,
      });
    }
    const x = String((e.us / duration) * 300);
    cursorLine?.setAttribute('x1', x);
    cursorLine?.setAttribute('x2', x);
  };
  document.querySelector('[data-edge-prev]')?.addEventListener('click', () => step(-1));
  document.querySelector('[data-edge-next]')?.addEventListener('click', () => step(1));

  /** I2C and SPI: every channel stacked, with the decoder's marks above the first. */
  const SVG = 'http://www.w3.org/2000/svg';
  const showChannels = (e: Extract<BenchEvent, { type: 'capture' }>) => {
    const svg = document.querySelector<SVGSVGElement>('[data-channels-svg]');
    if (!svg) return;
    const parts: SVGElement[] = [];
    const scale = (us: number) => 24 + (us / e.durationUs) * 272;
    (e.channels ?? []).forEach((ch, i) => {
      const top = 22 + i * 32;
      const y = (level: 0 | 1) => (level ? top : top + 18);
      let level = ch.idle;
      const points = [`24,${y(level)}`];
      for (const edge of ch.edges) {
        const x = scale(edge.us);
        points.push(`${x},${y(level)}`, `${x},${y(edge.level)}`);
        level = edge.level;
      }
      points.push(`296,${y(level)}`);
      const line = document.createElementNS(SVG, 'polyline');
      line.setAttribute('points', points.join(' '));
      const label = document.createElementNS(SVG, 'text');
      label.setAttribute('x', '1');
      label.setAttribute('y', String(top + 11));
      label.setAttribute('class', 'ch');
      label.textContent = `${ch.lead}${ch.pad ? ` ${ch.pad}` : ''}`;
      parts.push(line, label);
    });
    (e.annotations ?? []).forEach((a, i) => {
      const text = document.createElementNS(SVG, 'text');
      text.setAttribute('x', String(scale(a.us)));
      text.setAttribute('y', String(8 + (i % 2) * 7));
      text.textContent = a.label;
      parts.push(text);
    });
    svg.replaceChildren(...parts);
  };

  const showCapture = (e: Extract<BenchEvent, { type: 'capture' }>) => {
    const table = document.querySelector<HTMLTableElement>('[data-measurements]');
    const wave = document.querySelector<HTMLElement>('[data-waveform]');
    const stepper = document.querySelector<HTMLElement>('[data-edge-stepper]');
    const multi = document.querySelector<HTMLElement>('[data-channels]');
    if (e.decoder && e.decoder !== 'uart') {
      if (wave) wave.hidden = true;
      if (stepper) stepper.hidden = true;
      if (multi) multi.hidden = false;
      showChannels(e);
      const rows: [string, string][] = [
        [t('tools.decoderUsed'), t(`tools.decoder.${e.decoder}`)],
        [t('tools.decodedBus'), !e.grounded ? t('tools.noGround') : e.decoded || t('tools.nothingDecoded')],
      ];
      table?.querySelector('tbody')?.replaceChildren(
        ...rows.map(([k, v]) => {
          const tr = document.createElement('tr');
          const th = Object.assign(document.createElement('th'), { scope: 'row', textContent: k });
          tr.append(th, Object.assign(document.createElement('td'), { textContent: v }));
          return tr;
        }),
      );
      if (table) table.hidden = false;
      return;
    }
    if (multi) multi.hidden = true;
    edges = e.edges;
    duration = e.durationUs;
    cursor = -1;
    if (readout) readout.textContent = '';
    const y = (level: 0 | 1) => (level ? 10 : 50);
    let level = e.idle;
    const points = [`0,${y(level)}`];
    for (const edge of edges) {
      const x = (edge.us / duration) * 300;
      points.push(`${x},${y(level)}`, `${x},${y(edge.level)}`);
      level = edge.level;
    }
    points.push(`300,${y(level)}`);
    wave?.querySelector('polyline')?.setAttribute('points', points.join(' '));
    if (wave) wave.hidden = false;

    const rows: [string, string][] = [];
    const m: Measurements | null = e.measurements;
    if (!e.grounded) rows.push([t('tools.measurements'), t('tools.noGround')]);
    else if (!m || m.edges === 0) rows.push([t('tools.measurements'), t('tools.flat', { level: t(e.idle ? 'tools.high' : 'tools.low') })]);
    else {
      rows.push(
        [t('tools.edges'), String(m.edges)],
        [t('tools.minPulse'), m.minPulseUs === null ? '—' : `${m.minPulseUs} µs`],
        [t('tools.inferredBaud'), m.inferredBaud === null ? '—' : String(m.inferredBaud)],
        [t('tools.duty'), m.dutyCycle === null ? '—' : `${Math.round(m.dutyCycle * 100)}%`],
        [t('tools.decoded'), m.decoded.slice(-60) || '—'],
      );
    }
    const body = table?.querySelector('tbody');
    body?.replaceChildren(
      ...rows.map(([k, v]) => {
        const tr = document.createElement('tr');
        const th = document.createElement('th');
        th.scope = 'row';
        th.textContent = k;
        const td = document.createElement('td');
        td.textContent = v;
        tr.append(th, td);
        return tr;
      }),
    );
    if (table) table.hidden = false;
    if (stepper) stepper.hidden = edges.length === 0;
  };

  return {
    handle(events) {
      let rewired = false;
      for (const e of events) {
        if (e.type === 'wired') {
          wiring.set(`${e.tool}:${e.lead}`, e.pad);
          rewired = true;
          announce(
            e.pad
              ? t('tools.wired', { tool: toolNames[e.tool] ?? e.tool, lead: e.lead, pad: e.pad })
              : t('tools.unwired', { tool: toolNames[e.tool] ?? e.tool, lead: e.lead }),
          );
        } else if (e.type === 'meter') {
          const reading = e.volts === null ? t('tools.meterNoRef') : t('tools.meterVolts', { volts: e.volts.toFixed(2) });
          const el = document.querySelector<HTMLElement>('[data-meter-reading]');
          if (el) el.textContent = reading;
          if (deskMeter) deskMeter.textContent = e.volts === null ? '— V' : `${e.volts.toFixed(2)} V`;
          announce(t('tools.meterAnnounce', { reading }));
        } else if (e.type === 'capture') {
          showCapture(e);
        }
      }
      if (rewired) refreshWiring();
    },
    reset() {
      cancelDrag();
      wiring.clear();
      if (deskMeter) deskMeter.textContent = '— V';
      refreshWiring();
      const reading = document.querySelector<HTMLElement>('[data-meter-reading]');
      if (reading) reading.textContent = t('tools.meterIdle');
      for (const el of document.querySelectorAll<HTMLElement>('[data-measurements], [data-waveform], [data-edge-stepper]')) el.hidden = true;
      const baud = document.querySelector<HTMLSelectElement>('select[data-setting="uart-adapter:baud"]');
      if (baud) baud.value = '9600';
    },
  };
}
