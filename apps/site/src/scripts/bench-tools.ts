import type { BenchCommand, BenchEvent } from '@hwdojo/bench';
import { setUpAnalyzer } from './bench-analyzer.ts';
import { setUpPalette, type Placement } from './bench-palette.ts';
import { setUpLeads } from './bench-leads.ts';

/**
 * The Tool side of the Bench page: lead menus and dragging, wires, pads with
 * roving focus, the instrument windows, the multimeter readout and the logic
 * analyzer's capture. Talks to the Worker only through commands and events.
 */
export interface ToolStrings {
  [key: string]: string;
}

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');

export function setUpTools(opts: {
  desk: Placement;
  send(command: BenchCommand): void;
  announce(text: string): void;
  strings: ToolStrings;
  toolNames: Record<string, string>;
}): { handle(events: BenchEvent[]): void; reset(): void } {
  const { send, announce, strings, toolNames } = opts;
  const t = (k: string, v: Record<string, string> = {}) => fill(strings[k] ?? k, v);
  const wiring = new Map<string, string | null>(); // "tool:lead" -> pad
  const instruments = new Map([...document.querySelectorAll<HTMLElement>('[data-instrument]')].map((el) => [el.dataset.instrument!, el]));
  const deskBaud = document.querySelector<SVGTextElement>('[data-desk-baud]');
  const uart = document.querySelector<HTMLElement>('[data-instrument="uart-adapter"]');
  let activityTimer: number | undefined;
  const statusList = document.querySelector<HTMLElement>('[data-status-list]');
  const pads = [...document.querySelectorAll<SVGGElement>('[data-pad]')];

  // ---- Segments (UART / Probe / Flash): a tablist with arrow keys. ----
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-tool-panels] [role="tab"]')];
  const select = (tab: HTMLButtonElement, instrument?: string) => {
    document.querySelector('[data-bench]')?.toggleAttribute('data-show-settings', tab.id === 'seg-uart');
    const active = document.getElementById(tab.getAttribute('aria-controls') ?? '');
    const selectedWindow = active?.querySelector<HTMLElement>(`[data-window="${instrument}"]`);
    for (const win of active?.querySelectorAll<HTMLElement>('[data-window]') ?? []) {
      const device = instruments.get(win.dataset.window!);
      // Opening the Probe tab shows the lesson kit. Extra windows open
      // directly from a tool, so four meters never stack over the board.
      win.hidden = Boolean(device?.hidden || (selectedWindow ? selectedWindow !== win : device?.dataset.extra === 'true'));
    }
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
  const attach = (key: string, pad: string | null) => {
    const [tool, lead] = key.split(':');
    if (tool && lead) send({ type: 'attach', tool, lead, pad });
  };
  const leads = setUpLeads(wiring, pads, attach);
  const disconnects = document.querySelectorAll<HTMLButtonElement>('[data-disconnect-all]');
  const connected = (button: HTMLButtonElement) =>
    [...wiring].filter(([key, pad]) => pad && key.startsWith(`${button.dataset.disconnectAll}:`));
  for (const button of disconnects) {
    button.addEventListener('click', () => {
      leads.cancel();
      for (const [key] of connected(button)) attach(key, null);
    });
  }
  const menus = [...document.querySelectorAll<HTMLSelectElement>('select[data-lead]')];
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-inspect-tool]')) {
    button.addEventListener('click', () => {
      const menu = menus.find((el) => el.dataset.lead?.startsWith(`${button.dataset.inspectTool}:`));
      const panel = menu?.closest('[role="tabpanel"]');
      const tab = tabs.find((el) => el.getAttribute('aria-controls') === panel?.id);
      if (!menu || !tab) return;
      leads.cancel();
      select(tab, button.dataset.inspectTool);
      const id = button.dataset.inspectTool!;
      if (id === 'logic-probe' || id === 'frequency-counter') send({ type: 'capture', tool: id });
      const field = button.dataset.inspectTool === 'uart-adapter' ? panel?.querySelector<HTMLSelectElement>('[data-setting]') : menu;
      requestAnimationFrame(() => field?.focus({ preventScroll: true }));
    });
  }
  for (const trigger of document.querySelectorAll('[data-quick-capture], [data-model-capture]')) {
    trigger.addEventListener('click', () => {
      document.querySelector<HTMLButtonElement>('[data-inspect-tool="logic-analyzer"]')?.click();
      document.querySelector<HTMLButtonElement>('[data-capture]')?.click();
    });
  }
  for (const menu of menus) {
    menu.addEventListener('change', () => {
      leads.cancel();
      attach(menu.dataset.lead ?? '', menu.value || null);
    });
  }
  const settings = [...document.querySelectorAll<HTMLSelectElement>('select[data-setting]')];
  const baud = settings.find((menu) => menu.dataset.setting === 'uart-adapter:baud');
  const display = document.querySelector<HTMLSelectElement>('[data-model-baud]');
  // Step one connection or setting at a time on every desktop OS. Space,
  // pointer clicks and modified arrows still open the native picker.
  for (const field of [...menus, ...settings, display]) {
    if (!field) continue;
    field.addEventListener('keydown', (event) => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.defaultPrevented) return;
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      if (CSS.supports('selector(:open)') && field.matches(':open')) return;
      event.preventDefault();
      const next = field.selectedIndex + (event.key === 'ArrowDown' ? 1 : -1);
      if (next < 0 || next >= field.options.length) return;
      field.selectedIndex = next;
      field.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  display?.addEventListener('change', () => {
    if (!baud) return;
    baud.value = display.value;
    baud.dispatchEvent(new Event('change'));
  });
  const refreshBaud = () => {
    if (display && baud) display.value = baud.value;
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
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-sample]')) {
    button.addEventListener('click', () => send({ type: 'capture', tool: button.dataset.sample! }));
  }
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
      const key = handle.dataset.leadHandle ?? '';
      const pad = wiring.get(key);
      const label = handle.querySelector('[data-clip-name]');
      if (label) label.textContent = pad ? pad + ' ' : '';
      handle.dataset.attached = String(Boolean(pad));
      const [tool, lead] = key.split(':');
      handle.setAttribute('aria-label', pad ? `${toolNames[tool!]} ${pad} ${lead}` : leadName(key));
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
    const summary = document.querySelector('[data-connections]');
    if (summary && statusList) summary.replaceChildren(...[...statusList.children].map((item) => item.cloneNode(true)));
    for (const button of disconnects) button.disabled = connected(button).length === 0;
    leads.redraw();
  };

  const analyzer = setUpAnalyzer(t);
  const follow = document.querySelector<HTMLInputElement>('[data-analyzer-follow]');
  const stopFollowing = () => {
    if (!follow?.checked) return;
    follow.checked = false;
    send({ type: 'set', tool: 'logic-analyzer', key: 'follow', value: 0 });
  };
  follow?.addEventListener('change', () => {
    send({ type: 'set', tool: 'logic-analyzer', key: 'follow', value: Number(follow.checked) });
    if (follow.checked) send({ type: 'capture', tool: 'logic-analyzer' });
  });
  // Hold the frame while taking measurements or exporting a capture.
  document.querySelector('[data-analyzer-result]')?.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('svg.plot, [data-edge-next], [data-edge-prev], [data-edge-channel], [data-trace-export]')) stopFollowing();
  });
  function reading(id: string, value: string, description: string) {
    const device = instruments.get(id);
    const screen = device?.querySelector('[data-desk-meter], [data-desk-probe], [data-desk-counter]');
    const panel = document.getElementById(`bench-${id}`)?.querySelector('[data-meter-reading], [data-sample-reading]');
    if (screen) screen.textContent = value;
    if (panel) panel.textContent = description;
    device?.querySelector('[data-inspect-tool]')?.setAttribute('aria-description', description);
  }
  function clearReading(id: string) {
    if (id.startsWith('multimeter')) reading(id, '— V', t('tools.meterIdle'));
    if (id === 'logic-probe' || id === 'frequency-counter') {
      instruments.get(id)!.dataset.signal = 'idle';
      reading(id, id === 'logic-probe' ? '—' : '— Hz', t('tools.sampleIdle'));
    }
    if (id === 'logic-analyzer') analyzer.reset();
  }
  function showSample({ tool, level, rises, durationUs }: Extract<BenchEvent, { type: 'sample' }>) {
    const device = instruments.get(tool);
    if (!device || device.hidden) return;
    const connected = wiring.get(`${tool}:IN`) && wiring.get(`${tool}:GND`);
    if (level === null || !connected) {
      device.dataset.signal = 'idle';
      reading(tool, tool === 'logic-probe' ? '—' : '— Hz', t(connected ? 'tools.noSample' : 'tools.sampleIdle'));
      return;
    }
    const signal = rises ? 'pulse' : level ? 'high' : 'low';
    device.dataset.signal = signal;
    const hz = durationUs ? (rises * 1e6) / durationUs : 0;
    const rate = hz >= 1e6 ? `${+(hz / 1e6).toFixed(3)} MHz` : hz >= 1000 ? `${+(hz / 1000).toFixed(3)} kHz` : `${+hz.toFixed(2)} Hz`;
    const value = tool === 'logic-probe' ? signal.toUpperCase() : rate;
    const detail = t('tools.sampleDetail', { rises: String(rises), ms: String(+(durationUs / 1000).toFixed(4)) });
    reading(tool, value, `${value} · ${detail}`);
  }

  setUpPalette(opts.desk, toolNames, (id) => {
    leads.cancel();
    // Always clear both the worker and the local view, even if the last
    // connection is still in transit when the learner removes this tool.
    for (const menu of menus) {
      const key = menu.dataset.lead!;
      const [tool, lead] = key.split(':');
      if (id !== tool || !lead) continue;
      attach(key, null);
      wiring.delete(key);
      menu.value = '';
    }
    if (id === 'logic-analyzer') stopFollowing();
    clearReading(id);
    refreshWiring();
  }, announce, t);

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
          if (instruments.get(e.tool)?.hidden) continue;
          wiring.set(`${e.tool}:${e.lead}`, e.pad);
          rewired = true;
          announce(
            e.pad
              ? t('tools.wired', { tool: toolNames[e.tool] ?? e.tool, lead: e.lead, pad: e.pad })
              : t('tools.unwired', { tool: toolNames[e.tool] ?? e.tool, lead: e.lead }),
          );
        } else if (e.type === 'meter') {
          if (instruments.get(e.tool)?.hidden) continue;
          const connected = wiring.get(`${e.tool}:COM`) && wiring.get(`${e.tool}:V`);
          const value = e.volts === null ? '— V' : t('tools.meterVolts', { volts: e.volts.toFixed(2) });
          const text = e.volts === null ? t(connected ? 'tools.meterNoRef' : 'tools.meterIdle') : value;
          reading(e.tool, value, text);
          if (rewired) announce(t('tools.meterAnnounce', { name: toolNames[e.tool]!, reading: text }));
        } else if (e.type === 'sample') {
          showSample(e);
        } else if (e.type === 'capture' && !instruments.get(e.tool)?.hidden) {
          analyzer.showCapture(e);
        }
      }
      if (rewired) refreshWiring();
    },
    reset() {
      wiring.clear();
      leads.cancel();
      window.clearTimeout(activityTimer);
      if (uart) uart.dataset.activity = 'false';
      if (follow) follow.checked = false;
      for (const id of instruments.keys()) clearReading(id);
      for (const menu of [...settings, ...menus]) {
        const initial = [...menu.options].find((option) => option.defaultSelected);
        menu.selectedIndex = initial?.index ?? 0;
      }
      refreshBaud();
      refreshWiring();
    },
  };
}
