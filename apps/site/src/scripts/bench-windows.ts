/** Desk windows live outside the zoomed plane. Moving one must never move a probe or restart a terminal. */
export function setUpWindows(root: HTMLElement) {
  const surface = root.querySelector<HTMLElement>('[data-worktop]')!;
  const windows = [...surface.querySelectorAll<HTMLElement>('[data-window]')];
  const find = (name: string) => windows.find((w) => w.dataset.window === name);
  const action = (name: string) => root.querySelector<HTMLButtonElement>(`[data-desk-action="${name}"]`)!;
  let level = 2;
  const raise = (win: HTMLElement) => {
    win.style.zIndex = String(++level);
  };
  const clamp = (n: number, size: number) => Math.max(8, Math.min(size - 8, n));

  function place(win: HTMLElement, x: number, y: number) {
    win.style.left = `${clamp(x, surface.clientWidth - win.offsetWidth)}px`;
    win.style.top = `${clamp(y, surface.clientHeight - win.offsetHeight)}px`;
    win.style.bottom = 'auto';
    win.style.right = 'auto';
  }
  function constrain(win: HTMLElement) {
    if (!win.offsetWidth || win.hasAttribute('data-expanded')) return;
    if (
      win.style.left ||
      win.offsetLeft < 0 ||
      win.offsetTop < 0 ||
      win.offsetLeft + win.offsetWidth > surface.clientWidth ||
      win.offsetTop + win.offsetHeight > surface.clientHeight
    ) {
      place(win, win.offsetLeft, win.offsetTop);
    }
  }

  function show(win: HTMLElement, open: boolean) {
    win.hidden = !open;
    const name = win.dataset.window!;
    action(name)?.setAttribute('aria-pressed', String(open));
    root.querySelector(`[data-window-open="${name}"]`)?.setAttribute('aria-expanded', String(open));
    if (open) {
      raise(win);
      constrain(win);
    }
  }
  function minimize(win: HTMLElement) {
    show(win, false);
    const name = win.dataset.window!;
    const trigger = action(name) ?? root.querySelector<HTMLElement>(`[data-window-open="${name}"], [data-inspect-tool="${name}"], #seg-${name}`);
    trigger?.focus({ preventScroll: true });
  }
  const bounds = new ResizeObserver((entries) => {
    if (entries.some((entry) => entry.target === surface)) windows.forEach(constrain);
    else for (const { target } of entries) constrain(target as HTMLElement);
  });
  bounds.observe(surface);
  for (const win of windows) {
    bounds.observe(win);
    win.addEventListener('pointerdown', () => raise(win), true);
    win.addEventListener('focusin', () => raise(win));
    win.querySelector('[data-window-hide]')?.addEventListener('click', () => minimize(win));
    win.querySelector('[data-window-expand]')?.addEventListener('click', (event) => {
      const expanded = win.toggleAttribute('data-expanded');
      (event.currentTarget as HTMLElement).setAttribute('aria-pressed', String(expanded));
      if (!expanded) constrain(win);
    });
    win.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !(event.target instanceof HTMLSelectElement)) {
        event.preventDefault();
        minimize(win);
      }
    });
    const bar = win.querySelector<HTMLElement>('[data-window-handle]')!;
    let start: { id: number; x: number; y: number } | undefined;
    bar.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary || win.hasAttribute('data-expanded')) return;
      if ((event.target as Element).closest('button:not([data-window-grip]),input,select')) return;
      start = { id: event.pointerId, x: event.clientX - win.offsetLeft, y: event.clientY - win.offsetTop };
      bar.setPointerCapture(event.pointerId);
    });
    bar.addEventListener('pointermove', (event) => {
      if (start?.id === event.pointerId) place(win, event.clientX - start.x, event.clientY - start.y);
    });
    bar.addEventListener('lostpointercapture', () => {
      start = undefined;
    });
    bar.querySelector<HTMLElement>('[data-window-grip]')!.addEventListener('keydown', (event) => {
      if (win.hasAttribute('data-expanded')) return;
      const step = event.shiftKey ? 48 : 8;
      const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
      const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
      if (dx || dy) {
        event.preventDefault();
        place(win, win.offsetLeft + dx, win.offsetTop + dy);
      }
    });
  }

  const consoleWindow = find('console')!;
  function terminal(port?: string) {
    show(consoleWindow, true);
    if (port) document.getElementById(`tab-${port}`)?.click();
    const active = consoleWindow.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])');
    (active?.querySelector('input') ?? active?.querySelector<HTMLElement>('[data-terminal]'))?.focus();
  }
  const steps = (open: boolean) => {
    root.toggleAttribute('data-hide-steps', !open);
    action('steps').setAttribute('aria-pressed', String(open));
  };
  action('steps').addEventListener('click', () => steps(root.hasAttribute('data-hide-steps')));
  for (const name of ['console', 'flag']) {
    const win = find(name)!;
    action(name).addEventListener('click', () => {
      if (!win.hidden) minimize(win);
      else if (name === 'console') terminal();
      else {
        show(win, true);
        win.querySelector('input')?.focus();
      }
    });
  }
  let previous: HTMLElement[] = [];
  let previousSteps = true;
  action('focus').addEventListener('click', () => {
    const focus = root.toggleAttribute('data-immersive');
    root.removeAttribute('data-show-settings');
    action('focus').setAttribute('aria-pressed', String(focus));
    if (focus) {
      previousSteps = !root.hasAttribute('data-hide-steps');
      previous = windows.filter((win) => !win.hidden && win.offsetWidth > 0);
      steps(false);
      previous.forEach((win) => show(win, false));
    } else {
      steps(previousSteps);
      previous.forEach((win) => show(win, true));
    }
  });

  surface.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const port = event.target.closest<HTMLElement>('[data-open-port]')?.dataset.openPort;
    if (port) terminal(port);
    if (event.target.closest('[data-open-console]')) terminal('usb');
    const name = event.target.closest<HTMLElement>('[data-window-open]')?.dataset.windowOpen;
    if (name) {
      const win = find(name)!;
      show(win, Boolean(win.hidden));
    }
  });
  document.querySelector('a[href="#bench-console"]')?.addEventListener('click', () => terminal());
  document.querySelector('a[href="#bench-inspector"]')?.addEventListener('click', (event) => {
    event.preventDefault();
    const tab = root.querySelector<HTMLElement>('.segments [aria-selected=true]');
    if (tab?.offsetWidth) tab.focus();
    else if (root.querySelector('[data-palette]')) root.querySelector<HTMLElement>('[data-place-tool]')?.focus();
    else root.querySelector<HTMLElement>('[data-window-open="status"]')?.focus();
  });
  return {
    forget(name: string) {
      previous = previous.filter((win) => win.dataset.window !== name);
      const win = find(name);
      if (win) show(win, false);
    },
    restore() {
      for (const win of windows) {
        for (const rule of ['left', 'right', 'top', 'bottom', 'width', 'height', 'z-index']) win.style.removeProperty(rule);
        win.removeAttribute('data-expanded');
        win.querySelector('[data-window-expand]')?.setAttribute('aria-pressed', 'false');
      }
    },
  };
}
