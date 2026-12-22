import type { BenchEvent, Firmware } from '@hwdojo/bench';
import { BenchHost } from '@hwdojo/bench/host';
import { BenchState, type Checks, newlyMet } from '@hwdojo/bench/view';
import { type StepDto, StepsPane } from './bench-steps.ts';
import { setUpDesk } from './bench-desk.ts';
import { setUpDebug } from './bench-debug.ts';
import { setUpTools } from './bench-tools.ts';
import { setUpFlagForms } from './flag-form.ts';
import { fill, messages } from './session.ts';

type Key =
  | 'bench.ledOn'
  | 'bench.ledOff'
  | 'bench.ledBlinking'
  | 'bench.led'
  | 'bench.newLines.one'
  | 'bench.newLines.other'
  | 'bench.usbSerial'
  | 'bench.failed'
  | 'bench.loadFailed'
  | 'bench.loading'
  | 'bench.signIn'
  | 'pass.needed'
  | 'bench.stepMet'
  | 'bench.met'
  | 'bench.resumeCount'
  | 'progress.complete'
  | 'bench.saved'
  | 'bench.saving'
  | 'bench.saveRetry'
  | 'bench.saveFailed'
  | 'bench.showHint'
  | 'bench.hint';

const root = document.querySelector<HTMLElement>('[data-bench]');
const wide = window.matchMedia('(min-width: 64rem)').matches;
const strings = messages<Key>('bench-messages');
const t = (k: Key, v: Record<string, string> = {}) => fill(strings[k] ?? '', v);
const lab = root?.dataset.lab ?? '';
const announcer = document.querySelector<HTMLElement>('[data-announcer]');
const announce = (text: string) => {
  if (announcer) announcer.textContent = text;
};

// ---- Steps: Bench-only bodies and hints, for signed-in Learners on any screen. ----
const stepsRoot = document.querySelector<HTMLElement>('[data-steps]');
const steps =
  root && stepsRoot
    ? new StepsPane(
        stepsRoot,
        lab,
        {
          met: t('bench.met'),
          showHint: strings['bench.showHint'] ?? '',
          hint: strings['bench.hint'] ?? '',
          stepMet: strings['bench.stepMet'] ?? '',
          resumeCount: strings['bench.resumeCount'] ?? '',
          complete: t('progress.complete'),
          saved: t('bench.saved'),
          saving: t('bench.saving'),
          saveRetry: t('bench.saveRetry'),
          saveFailed: t('bench.saveFailed'),
        },
        announce,
      )
    : null;
const stepsLoaded = root
  ? fetch(`/api/labs/${encodeURIComponent(lab)}/steps`, { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(async (res) => {
        // A Paid Lab without a current Pass: offer one (the Steps' titles stay readable).
        if (res.status === 403) document.querySelector<HTMLElement>('[data-narrow-pass]')?.removeAttribute('hidden');
        return res.ok ? ((await res.json()) as { steps: StepDto[]; met: string[]; complete: boolean }) : null;
      })
      .catch(() => null)
  : Promise.resolve(null);
void stepsLoaded.then((data) => {
  if (!data) return;
  steps?.render(data.steps, data.met, data.complete, wide);
  document.addEventListener('hwdojo:flag-accepted', () => steps?.flagAccepted(), { once: true });
  // Signed in (the Steps loaded): the Flag form is usable on any screen.
  setUpFlagForms(data.complete);
  stepsRoot?.querySelector('[data-step-flag]')?.addEventListener('click', () => {
    if (window.matchMedia('(min-width: 64rem)').matches) {
      if (root?.querySelector<HTMLElement>('[data-window="flag"]')?.hidden) {
        root.querySelector<HTMLButtonElement>('[data-desk-action="flag"]')?.click();
      }
      document.getElementById('flag-wide-input')?.focus();
    } else {
      document.getElementById('flag-narrow-input')?.focus();
    }
  });
});

if (root && wide) {
  const desk = setUpDesk(root);
  const overlay = document.querySelector<HTMLElement>('[data-overlay]');
  const overlayText = document.querySelector<HTMLElement>('[data-overlay-text]');
  const resetButton = document.querySelector<HTMLButtonElement>('[data-reset]');
  const dialog = document.querySelector<HTMLDialogElement>('[data-reset-dialog]');
  const showOverlay = (text: string, action?: 'signin' | 'reset' | 'pass') => {
    if (!overlay || !overlayText) return;
    overlay.hidden = false;
    overlayText.textContent = text;
    document.querySelector<HTMLElement>('[data-overlay-signin]')!.hidden = action !== 'signin';
    document.querySelector<HTMLElement>('[data-overlay-reset]')!.hidden = action !== 'reset';
    document.querySelector<HTMLElement>('[data-overlay-pass]')!.hidden = action !== 'pass';
  };

  // ---- Terminals: plain DOM text, one per port; never a live region (a fast UART would drown a screen reader). ----
  const readAloud = document.querySelector<HTMLInputElement>('[data-read-aloud]');
  const MAX_LINES = 2000;
  const terminals = new Map<string, { el: HTMLElement; partial: string; newLines: string[]; label: string }>();
  for (const el of document.querySelectorAll<HTMLElement>('[data-terminal]')) {
    const port = el.dataset.terminal ?? '';
    terminals.set(port, { el, partial: '', newLines: [], label: (el.getAttribute('aria-label') ?? port).split(':')[0] ?? port });
  }
  /** A character followed by a backspace (how a console erases what you typed). */
  const BACKSPACED = new RegExp(`.${String.fromCharCode(8)}`, 'g');
  /** After the Learner sends a command, its response is read out in full (not summarised). */
  let respondingUntil = 0;
  let response: string[] = [];
  const writeTerminal = (port: string, text: string) => {
    const term = terminals.get(port);
    if (!term) return;
    const { el } = term;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
    // eslint-disable-next-line no-control-regex -- strips ANSI escape sequences (ESC [ … letter) from UART output
    const clean = (term.partial + text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')).replace(/\r/g, '');
    const chunks = clean.split('\n');
    term.partial = chunks.pop() ?? '';
    const last = el.lastElementChild as HTMLElement | null;
    const open = last?.dataset.open === 'true' ? last : null;
    for (const line of chunks) {
      const div = open && line === chunks[0] ? open : document.createElement('div');
      div.dataset.open = 'false';
      div.textContent = line.replace(BACKSPACED, '') || '\u00a0';
      if (div !== open) el.append(div);
      if (performance.now() < respondingUntil) response.push(line);
      else term.newLines.push(line);
    }
    // The unfinished line (a prompt such as "login: ") is shown as it arrives.
    if (term.partial) {
      let tail = el.lastElementChild as HTMLElement | null;
      if (tail?.dataset.open !== 'true') {
        tail = document.createElement('div');
        tail.dataset.open = 'true';
        el.append(tail);
      }
      tail.textContent = term.partial;
    }
    while (el.childElementCount > MAX_LINES) el.firstElementChild?.remove();
    if (atBottom) el.scrollTop = el.scrollHeight;
  };
  // Polite summary at most every 3 s per port; or every line when the Learner opted in.
  setInterval(() => {
    if (response.length && performance.now() >= respondingUntil) {
      announce(response.filter(Boolean).join('. '));
      response = [];
    }
    for (const term of terminals.values()) {
      if (term.newLines.length === 0) continue;
      if (readAloud?.checked) announce(term.newLines.filter(Boolean).join('. '));
      else announce(t(term.newLines.length === 1 ? 'bench.newLines.one' : 'bench.newLines.other', { port: term.label, count: String(term.newLines.length) }));
      term.newLines = [];
    }
  }, 1000);

  // Console tabs (one per port), with arrow keys.
  const consoleTabs = [...document.querySelectorAll<HTMLButtonElement>('[data-console-tabs] [role="tab"]')];
  const pickConsole = (tab: HTMLButtonElement) => {
    for (const other of consoleTabs) {
      const on = other === tab;
      other.setAttribute('aria-selected', String(on));
      other.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(other.getAttribute('aria-controls') ?? '');
      if (panel) panel.hidden = !on;
    }
  };
  consoleTabs.forEach((tab, i) => {
    tab.addEventListener('click', () => pickConsole(tab));
    tab.addEventListener('keydown', (e) => {
      const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
      if (next === null) return;
      const target = consoleTabs[(next + consoleTabs.length) % consoleTabs.length];
      if (target) {
        pickConsole(target);
        target.focus();
      }
    });
  });

  // ---- LED: state in words, visual flips capped at 3 per second (WCAG 2.3.1). ----
  const ledBody = document.querySelector<SVGElement>('[data-led-body]');
  const ledStatus = document.querySelector<HTMLElement>('[data-status-led]');
  const ledId = ledStatus?.dataset.statusLed ?? 'L';
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let toggles: number[] = [];
  let ledOn = false;
  let lastFlip = 0;
  let flipTimer = 0;
  let lastState = '';
  /** A steady LED sends no events: once none has come for a while, it isn't blinking any more. */
  let steadyTimer = 0;
  const STEADY_MS = 2500;
  const renderLed = () => {
    if (!ledBody) return;
    const now = performance.now();
    const wait = 334 - (now - lastFlip);
    if (wait > 0) {
      if (!flipTimer) flipTimer = window.setTimeout(() => ((flipTimer = 0), renderLed()), wait);
      return;
    }
    lastFlip = now;
    ledBody.dataset.on = String(ledOn);
  };
  const onLed = (on: boolean, at: number) => {
    ledOn = on;
    toggles = [...toggles.filter((x) => at - x < 2000), at];
    window.clearTimeout(steadyTimer);
    steadyTimer = window.setTimeout(() => {
      toggles = [];
      describeLed();
    }, STEADY_MS);
    describeLed();
  };
  const describeLed = () => {
    const on = ledOn;
    const blinking = toggles.length >= 3;
    const state = blinking
      ? t('bench.ledBlinking', { rate: String(Math.max(1, Math.round(toggles.length / 2 / 2))) })
      : t(on ? 'bench.ledOn' : 'bench.ledOff');
    if (ledBody) {
      ledBody.dataset.blinking = String(blinking);
      ledBody.dataset.reduced = String(reduced);
    }
    if (!(reduced && blinking)) renderLed();
    const text = t('bench.led', { id: ledId, state });
    if (ledStatus) ledStatus.textContent = text;
    // Announce changes of kind (off → blinking), never each blink.
    const kind = blinking ? 'blinking' : on ? 'on' : 'off';
    if (kind !== lastState) {
      lastState = kind;
      announce(text);
    }
  };

  let tools: ReturnType<typeof setUpTools> | null = null;
  let debug: ReturnType<typeof setUpDebug> | null = null;

  // ---- Checks: pure predicates over BenchView, run at most once per frame; met Steps latch. ----
  const state = new BenchState();
  let checks: Checks = {};
  let checkScheduled = false;
  const runChecks = () => {
    checkScheduled = false;
    if (!steps) return;
    for (const slug of newlyMet(checks, state.view(), steps.met)) steps.markMet(slug);
  };
  const scheduleChecks = () => {
    if (!checkScheduled) {
      checkScheduled = true;
      requestAnimationFrame(runChecks);
    }
  };

  const handle = (events: BenchEvent[]) => {
    state.apply(events);
    desk.handle(events);
    scheduleChecks();
    tools?.handle(events);
    debug?.handle(events);
    for (const e of events) {
      if (e.type === 'serial') writeTerminal(e.port, e.text);
      else if (e.type === 'led') onLed(e.on, e.at);
      else if (e.type === 'booted') {
        if (overlay) overlay.hidden = true;
        if (resetButton) resetButton.disabled = false;
      } else if (e.type === 'error') {
        console.error('Bench error:', e.message);
        showOverlay(t('bench.failed'), 'reset');
      }
    }
  };

  const clear = () => {
    state.reset();
    desk.reset();
    for (const term of terminals.values()) {
      term.el.replaceChildren();
      term.partial = '';
      term.newLines = [];
    }
    tools?.reset();
    debug?.reset();
    toggles = [];
    lastState = '';
    onLed(false, 0);
  };

  const res = await fetch(`/api/labs/${encodeURIComponent(lab)}/bench`, { credentials: 'same-origin', headers: { accept: 'application/json' } }).catch(
    () => null,
  );
  if (!res) {
    showOverlay(t('bench.loadFailed'));
  } else if (res.status === 401) {
    showOverlay(t('bench.signIn'), 'signin');
  } else if (res.status === 403) {
    showOverlay(t('pass.needed'), 'pass');
  } else if (!res.ok) {
    showOverlay(t('bench.loadFailed'));
  } else {
    const data = (await res.json()) as { board: string; complete: boolean; firmware: Firmware };
    if (data.complete) {
      state.flagWasAccepted();
      steps?.flagAccepted();
    }
    document.addEventListener('hwdojo:flag-accepted', () => {
      state.flagWasAccepted();
      scheduleChecks();
    });
    // The Lab's Checks module, served behind the same sign-in as the firmware.
    try {
      const mod = (await import(/* @vite-ignore */ `/api/labs/${encodeURIComponent(lab)}/checks.js`)) as { default?: Checks };
      checks = mod.default ?? {};
    } catch (error) {
      console.error('Checks failed to load:', error);
    }
    await stepsLoaded;
    const host = new BenchHost(data.board, data.firmware, () => new Worker(new URL('../workers/bench.ts', import.meta.url), { type: 'module' }));
    host.subscribe(handle);
    host.start();
    if (document.querySelector('[data-tool-panels]')) {
      tools = setUpTools({
        desk,
        send: (command) => host.send(command),
        announce,
        strings: messages<string>('tool-messages'),
        toolNames: messages<string>('tool-names'),
      });
    }
    if (document.querySelector('[data-swd-status], [data-dump-viewer]')) {
      debug = setUpDebug({
        send: (command) => host.send(command),
        announce,
        strings: messages<string>('tool-messages'),
        onDownload: (name) => {
          state.downloaded(name);
          scheduleChecks();
        },
      });
    }
    // Typing into a Tool's terminal (the UART adapter): each line goes out with Enter as CR.
    for (const form of document.querySelectorAll<HTMLFormElement>('[data-terminal-input]')) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const input = form.querySelector('input');
        host.send({ type: 'tool-input', tool: form.dataset.terminalInput ?? '', text: `${input?.value ?? ''}\r` });
        if (input) input.value = '';
        respondingUntil = performance.now() + 1500;
        response = [];
      });
    }

    const reset = () => {
      clear();
      showOverlay(t('bench.loading'));
      host.reset();
    };
    resetButton?.addEventListener('click', () => dialog?.showModal());
    root.querySelector('[data-model-reset]')?.addEventListener('click', () => resetButton?.click());
    dialog?.addEventListener('close', () => {
      if (dialog.returnValue === 'reset') reset();
    });
    document.querySelector('[data-overlay-reset]')?.addEventListener('click', reset);
    window.addEventListener('pagehide', () => {
      // Files made on the Bench live only in this tab: leaving clears them.
      debug?.dispose();
      host.dispose();
    });
    window.addEventListener('pageshow', (event) => {
      // Back can restore this page without its Worker: load it again, so access and saved Steps are current too.
      if (event.persisted) location.reload();
    });
  }
}
