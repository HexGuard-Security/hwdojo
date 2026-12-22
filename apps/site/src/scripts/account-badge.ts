import { fill, initials, lookupSession, sessionState, type SessionUser } from './session.ts';

/** A disclosure with native links, not a composite control. Tab follows normal document order. */
function attachMenu(slot: HTMLElement, user: SessionUser) {
  slot.replaceChildren(slot.querySelector('template')!.content);
  const toggle = slot.querySelector<HTMLButtonElement>('.avatar')!;
  const panel = slot.querySelector<HTMLElement>('[data-account-menu]')!;
  const sheet = panel.querySelector<HTMLElement>('.sheet')!;
  const actions = [...sheet.querySelectorAll<HTMLElement>('a, button')];
  const signOut = sheet.querySelector<HTMLButtonElement>('[data-menu-sign-out]')!;
  const failure = sheet.querySelector<HTMLElement>('[role="alert"]')!;
  const identity = { name: user.name, email: user.email };

  function update({ name, email }: Partial<typeof identity>) {
    identity.name = name ?? identity.name;
    identity.email = email ?? identity.email;
    const label = identity.name || identity.email;
    const monogram = initials(label);
    const accessibleName = label.toUpperCase() === monogram ? label : `${label} · ${monogram}`;
    toggle.setAttribute('aria-label', fill(slot.dataset.label ?? '{name}', { name: accessibleName }));
    toggle.querySelector('.initials')!.textContent = sheet.querySelector('.initials')!.textContent = monogram;
    for (const [selector, value] of [['[data-menu-name]', identity.name], ['[data-menu-email]', identity.email]] as const) {
      const field = sheet.querySelector<HTMLElement>(selector)!;
      field.textContent = value;
      field.title = value;
    }
  }
  update(identity);
  window.addEventListener('account-identity', (event) => update((event as CustomEvent<Partial<typeof identity>>).detail));

  function close() {
    toggle.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    // Keep the target of aria-controls, but leave personal details and duplicate links out of the page.
    sheet.remove();
  }
  function open() {
    if (!panel.hidden) return;
    panel.append(sheet);
    for (const a of sheet.querySelectorAll('a')) {
      if (a.pathname === location.pathname && a.hash === location.hash) a.setAttribute('aria-current', a.hash ? 'location' : 'page');
      else a.removeAttribute('aria-current');
    }
    panel.hidden = false;
    panel.scrollTop = 0;
    toggle.setAttribute('aria-expanded', 'true');
  }

  close();
  toggle.addEventListener('click', () => (panel.hidden ? open() : close()));
  sheet.addEventListener('click', (event) => {
    if ((event.target as Element).closest('a')) close();
  });
  const dismiss = (event: Event) => {
    if (!panel.hidden && !slot.contains(event.target as Node)) close();
  };
  document.addEventListener('pointerdown', dismiss);
  document.addEventListener('focusin', dismiss);
  window.addEventListener('pagehide', close);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      // Close the menu before the Bench handles Escape for a selected probe or tool window.
      event.preventDefault();
      event.stopPropagation();
      close();
      toggle.focus();
    }
  }, { capture: true });
  slot.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    open();
    const focused = actions.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowDown' ? focused + 1 : (focused < 0 ? 0 : focused) - 1;
    actions[(next + actions.length) % actions.length]?.focus();
  });
  signOut.addEventListener('click', async () => {
    signOut.disabled = true;
    failure.hidden = true;
    try {
      const { authClient } = await import('./auth-client.ts');
      const { error } = await authClient.signOut();
      if (!error) return location.assign('/');
    } catch {
      // A failed client import or lost connection leaves the current session unconfirmed.
    }
    signOut.disabled = false;
    failure.hidden = false;
    if (!panel.hidden) failure.scrollIntoView({ block: 'nearest' });
  });
}

// Unknown (after one retry) keeps the placeholder. Never guess that the Learner is signed out.
const slots = document.querySelectorAll<HTMLElement>('[data-account-slot]');
const tabs = document.querySelectorAll<HTMLAnchorElement>('[data-account-tab]');
const home = document.querySelector<HTMLAnchorElement>('[data-home-tab]');
if (slots.length || tabs.length || home) {
  const state = await sessionState();
  if (state.kind === 'signed-in') {
    void import('./consent-ask.ts').then((m) => m.askOnce());
    if (home) {
      home.href = '/my-dojo';
      home.querySelector('span')!.textContent = home.dataset.homeTab!;
      if (location.pathname.replace(/\/+$/, '') === home.pathname) home.setAttribute('aria-current', 'page');
      else home.removeAttribute('aria-current');
    }
  }
  const here = location.pathname + location.search + location.hash;
  const next = here === '/' ? '/my-dojo' : here;
  for (const slot of slots) {
    if (state.kind === 'signed-in') attachMenu(slot, state.user);
    else if (state.kind !== 'unknown') {
      const link = document.createElement('a');
      link.href = location.pathname === '/sign-in' ? here : `/sign-in?next=${encodeURIComponent(next)}`;
      link.className = 'button';
      link.textContent = slot.dataset.signIn ?? 'Sign In';
      slot.replaceChildren(link);
    }
  }
  if (state.kind === 'signed-out') for (const tab of tabs) tab.href = `/sign-in?next=${encodeURIComponent('/account')}`;

  // A page restored from history may belong to a previous session.
  window.addEventListener('pageshow', async (event) => {
    if (!event.persisted) return;
    const current = await lookupSession();
    if (current.kind === 'unknown') return;
    if (current.kind !== state.kind || (current.kind === 'signed-in' && state.kind === 'signed-in' && current.user.id !== state.user.id)) {
      location.reload();
    } else if (current.kind === 'signed-in') {
      window.dispatchEvent(new CustomEvent('account-identity', { detail: current.user }));
    }
  });
}
