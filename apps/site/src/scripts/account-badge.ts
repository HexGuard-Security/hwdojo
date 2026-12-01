import { currentUser, fill, initials } from './session.ts';

/** Personal state is layered on the client over the same static page (ADR 0005). */
const slots = document.querySelectorAll<HTMLAnchorElement>('[data-account-link]');
if (slots.length) {
  const user = await currentUser();
  for (const link of slots) {
    if (user) {
      link.href = '/account';
      link.textContent = initials(user.name);
      link.classList.add('avatar');
      link.classList.remove('button');
      link.setAttribute('aria-label', fill(link.dataset.label ?? '{name}', { name: user.name }));
    } else {
      link.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
    }
  }
}
