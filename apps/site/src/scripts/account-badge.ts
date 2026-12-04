import { fill, initials, sessionState } from './session.ts';

/**
 * Personal state is layered on the client over the same static page (ADR 0005). Only a real
 * answer replaces the placeholder: signed in → the avatar; signed out → Sign In. Unknown (after
 * one retry) leaves the placeholder, never a wrong Sign In.
 */
const slots = document.querySelectorAll<HTMLElement>('[data-account-slot]');
const tabs = document.querySelectorAll<HTMLAnchorElement>('[data-account-tab]');
if (slots.length || tabs.length) {
  const state = await sessionState();
  if (state.kind === 'signed-in') void import('./consent-ask.ts').then((m) => m.askOnce());
  const here = location.pathname + location.search;
  for (const slot of slots) {
    if (state.kind === 'unknown') continue;
    const link = document.createElement('a');
    if (state.kind === 'signed-in') {
      link.href = '/account';
      link.className = 'avatar';
      link.textContent = initials(state.user.name);
      link.setAttribute('aria-label', fill(slot.dataset.label ?? '{name}', { name: state.user.name }));
    } else {
      link.href = `/sign-in?next=${encodeURIComponent(here)}`;
      link.className = 'button';
      link.textContent = slot.dataset.signIn ?? 'Sign In';
    }
    slot.replaceChildren(link);
  }
  // Signed out, the Account tab leads to sign-in and back to Account.
  if (state.kind === 'signed-out') for (const tab of tabs) tab.href = `/sign-in?next=${encodeURIComponent('/account')}`;
}
