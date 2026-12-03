import { adminGate } from './admin-gate.ts';
import { messages } from './session.ts';

/** /admin: shows the Overview cards this viewer's sections allow. "Needs you" cards arrive with their sections. */
const s = messages<string>('admin-messages');
const viewer = await adminGate(s, '/admin', 'overview');
if (viewer) {
  document.querySelector<HTMLElement>('[data-admin]')!.hidden = false;
  for (const card of document.querySelectorAll<HTMLElement>('[data-overview-card]')) {
    card.hidden = !viewer.sections.includes(card.dataset.overviewCard ?? '');
  }
}
