import type { BenchCommand, BenchEvent, Measurements } from '@hwdojo/bench';
import { setUpLeads } from './bench-leads.ts';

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
  const deskMeter = document.querySelector<SVGTextElement>('[data-desk-meter]');
  const deskBaud = document.querySelector<SVGTextElement>('[data-desk-baud]');
  const deskWave = document.querySelector<SVGPolylineElement>('[data-desk-wave]');
  const uart = document.querySelector<HTMLElement>('[data-instrument="uart-adapter"]');
  let activityTimer: number | undefined;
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
  const leads = setUpLeads(wiring, pads, send);
  const menus = [...document.querySelectorAll<HTMLSelectElement>('select[data-lead]')];
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-inspect-tool]')) {
    button.addEventListener('click', () => {
      const menu = menus.find((el) => el.dataset.lead?.startsWith(`${button.dataset.inspectTool}:`));
      const panel = menu?.closest('[role="tabpanel"]');
      const tab = tabs.find((el) => el.getAttribute('aria-controls') === panel?.id);
      if (!menu || !tab) return;
      leads.cancel();
      select(tab);
      requestAnimationFrame(() => menu.focus());
    });
  }
  for (const menu of menus) {
    menu.addEventListener('change', () => {
      leads.cancel();
      const [tool, lead] = (menu.dataset.lead ?? '').split(':');
      if (tool && lead) send({ type: 'attach', tool, lead, pad: menu.value || null });
    });
  }
  const settings = [...document.querySelectorAll<HTMLSelectElement>('select[data-setting]')];
  const baud = settings.find((menu) => menu.dataset.setting === 'uart-adapter:baud');
  const refreshBaud = () => {
    if (deskBaud && baud) deskBaud.textContent = baud.value;
  };
  refreshBaud();
  for (const menu of settings) {
    menu.addEventListener('change', () => {
      if (menu === baud) refreshBaud();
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

  const refreshWiring = () => {
    for (const pad of pads) {
      const id = pad.dataset.pad ?? '';
      const connections = [...wiring].filter(([, p]) => p === id).map(([k]) => leadName(k));
      pad.dataset.connected = String(connections.length > 0);
      pad.setAttribute(
        'aria-label',
        t('tools.padLabel', { pad: id, connections: connections.length ? t('tools.padConnected', { leads: connections.join(', ') }) : t('tools.padFree') }),
      );
    }
    for (const handle of document.querySelectorAll<HTMLElement>('[data-lead-handle]')) {
      handle.dataset.attached = String(Boolean(wiring.get(handle.dataset.leadHandle ?? '')));
    }
    // Mirror wiring into the menus (drag-and-drop changes them too), but never the menu the Learner is in:
    // a confirmation for an earlier choice would otherwise overwrite the one they just made.
    for (const menu of menus) {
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
    leads.redraw();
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

  const trace = (e: Extract<BenchEvent, { type: 'capture' }>, width: number, high: number, low: number, detail = false) => {
    // Hundreds of transitions collapse into a solid block on the small
    // screen. Show a detail of the burst there and the complete trace in the inspector.
    let start = 0;
    let end = e.durationUs;
    if (detail) {
      const i = e.edges.findIndex((edge) => edge.us >= 0);
      const first = e.edges[i];
      const last = e.edges[i + 16];
      if (first && last && last.us > first.us) {
        const margin = (last.us - first.us) / 16;
        start = Math.max(0, first.us - margin);
        end = Math.min(e.durationUs, last.us + margin);
      }
    }
    let y = e.idle ? high : low;
    const points = [`0,${y}`];
    for (const edge of e.edges) {
      if (edge.us > end) break;
      const x = Math.max(0, ((edge.us - start) / (end - start)) * width);
      points.push(`${x},${y}`);
      y = edge.level ? high : low;
      points.push(`${x},${y}`);
    }
    points.push(`${width},${y}`);
    return points.join(' ');
  };

  const showCapture = (e: Extract<BenchEvent, { type: 'capture' }>) => {
    const table = document.querySelector<HTMLTableElement>('[data-measurements]');
    const wave = document.querySelector<HTMLElement>('[data-waveform]');
    const stepper = document.querySelector<HTMLElement>('[data-edge-stepper]');
    const multi = document.querySelector<HTMLElement>('[data-channels]');
    // The instrument screen mirrors the first captured channel in every decoder.
    deskWave?.setAttribute('points', e.grounded && e.channel ? trace(e, 100, 2, 26, true) : '');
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
    wave?.querySelector('polyline')?.setAttribute('points', trace(e, 300, 10, 50));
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
      if (uart && events.some((e) => e.type === 'serial' && e.port === 'uart-adapter')) {
        uart.dataset.activity = 'true';
        window.clearTimeout(activityTimer);
        activityTimer = window.setTimeout(() => { uart.dataset.activity = 'false'; }, 180);
      }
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
      wiring.clear();
      leads.cancel();
      window.clearTimeout(activityTimer);
      if (uart) uart.dataset.activity = 'false';
      if (deskMeter) deskMeter.textContent = '— V';
      deskWave?.setAttribute('points', '');
      edges = [];
      cursor = -1;
      for (const menu of [...settings, ...menus]) {
        const initial = [...menu.options].find((option) => option.defaultSelected);
        menu.selectedIndex = initial?.index ?? 0;
      }
      refreshBaud();
      refreshWiring();
      const reading = document.querySelector<HTMLElement>('[data-meter-reading]');
      if (reading) reading.textContent = t('tools.meterIdle');
      for (const el of document.querySelectorAll<HTMLElement>('[data-measurements], [data-waveform], [data-edge-stepper], [data-channels]')) el.hidden = true;
    },
  };
}
