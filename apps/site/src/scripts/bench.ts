import type { BenchEvent, Firmware } from '@hwdojo/bench';
import { BenchHost } from '@hwdojo/bench/host';
import { BenchState, type Checks, newlyMet } from '@hwdojo/bench/view';
import { type StepDto, StepsPane } from './bench-steps.ts';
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
  | 'bench.stepMet'
  | 'bench.met'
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
      .then(async (res) => (res.ok ? ((await res.json()) as { steps: StepDto[]; met: string[]; complete: boolean }) : null))
      .catch(() => null)
  : Promise.resolve(null);
void stepsLoaded.then((data) => {
  if (!data) return;
  steps?.render(data.steps, data.met);
  // Signed in (the Steps loaded): the Flag form is usable on any screen.
  setUpFlagForms(data.complete);
});

if (root && wide) {
  const overlay = document.querySelector<HTMLElement>('[data-overlay]');
  const overlayText = document.querySelector<HTMLElement>('[data-overlay-text]');
  const resetButton = document.querySelector<HTMLButtonElement>('[data-reset]');
  const dialog = document.querySelector<HTMLDialogElement>('[data-reset-dialog]');
  const showOverlay = (text: string, action?: 'signin' | 'reset') => {
    if (!overlay || !overlayText) return;
    overlay.hidden = false;
    overlayText.textContent = text;
    document.querySelector<HTMLElement>('[data-overlay-signin]')!.hidden = action !== 'signin';
    document.querySelector<HTMLElement>('[data-overlay-reset]')!.hidden = action !== 'reset';
  };

  // ---- Terminal: plain DOM text; never a live region (a fast UART would drown a screen reader). ----
  const terminal = document.querySelector<HTMLElement>('[data-terminal]');
  const readAloud = document.querySelector<HTMLInputElement>('[data-read-aloud]');
  const MAX_LINES = 2000;
  let partial = '';
  let newLines: string[] = [];
  const writeTerminal = (text: string) => {
    if (!terminal) return;
    const atBottom = terminal.scrollTop + terminal.clientHeight >= terminal.scrollHeight - 4;
    // eslint-disable-next-line no-control-regex -- strips ANSI escape sequences (ESC [ … letter) from UART output
    const chunks = (partial + text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\r/g, '')).split('\n');
    partial = chunks.pop() ?? '';
    for (const line of chunks) {
      const div = document.createElement('div');
      div.textContent = line || ' ';
      terminal.append(div);
      newLines.push(line);
    }
    while (terminal.childElementCount > MAX_LINES) terminal.firstElementChild?.remove();
    if (atBottom) terminal.scrollTop = terminal.scrollHeight;
  };
  // Polite summary at most every 3 s; or every line when the Learner opted in.
  setInterval(() => {
    if (newLines.length === 0) return;
    const port = t('bench.usbSerial');
    if (readAloud?.checked) announce(newLines.filter(Boolean).join('. '));
    else announce(t(newLines.length === 1 ? 'bench.newLines.one' : 'bench.newLines.other', { port, count: String(newLines.length) }));
    newLines = [];
  }, 3000);

  // ---- LED: state in words, visual flips capped at 3 per second (WCAG 2.3.1). ----
  const ledBody = document.querySelector<SVGElement>('[data-led-body]');
  const ledStatus = document.querySelector<HTMLElement>('[data-status-led="L"]');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let toggles: number[] = [];
  let ledOn = false;
  let lastFlip = 0;
  let flipTimer = 0;
  let lastState = '';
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
    const blinking = toggles.length >= 3;
    const state = blinking
      ? t('bench.ledBlinking', { rate: String(Math.max(1, Math.round(toggles.length / 2 / 2))) })
      : t(on ? 'bench.ledOn' : 'bench.ledOff');
    if (ledBody) {
      ledBody.dataset.blinking = String(blinking);
      ledBody.dataset.reduced = String(reduced);
    }
    if (!(reduced && blinking)) renderLed();
    const text = t('bench.led', { id: 'L', state });
    if (ledStatus) ledStatus.textContent = text;
    // Announce changes of kind (off → blinking), never each blink.
    const kind = blinking ? 'blinking' : on ? 'on' : 'off';
    if (kind !== lastState) {
      lastState = kind;
      announce(text);
    }
  };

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
    scheduleChecks();
    for (const e of events) {
      if (e.type === 'serial') writeTerminal(e.text);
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
    if (terminal) terminal.replaceChildren();
    partial = '';
    newLines = [];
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
  } else if (!res.ok) {
    showOverlay(t('bench.loadFailed'));
  } else {
    const data = (await res.json()) as { board: string; complete: boolean; firmware: Firmware };
    if (data.complete) state.flagWasAccepted();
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

    const reset = () => {
      clear();
      showOverlay(t('bench.loading'));
      host.reset();
    };
    resetButton?.addEventListener('click', () => dialog?.showModal());
    dialog?.addEventListener('close', () => {
      if (dialog.returnValue === 'reset') reset();
    });
    document.querySelector('[data-overlay-reset]')?.addEventListener('click', reset);
    window.addEventListener('pagehide', () => host.dispose());
  }
}
