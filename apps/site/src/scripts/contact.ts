import { fill, messages } from './session.ts';

/** /contact: posts to /api/contact (Turnstile token in a header), then says where the reply will go. */
type Key = 'contact.sending' | 'contact.sent' | 'contact.error.fields' | 'contact.error.turnstile' | 'contact.error.tooMany' | 'contact.error.generic' | 'contact.brokenLink';
const strings = messages<Key>('contact-messages');
const t = (k: Key, v: Record<string, string> = {}) => fill(strings[k] ?? '', v);

declare global {
  interface Window {
    turnstile?: { getResponse(el?: Element): string | undefined; reset(el?: Element): void };
  }
}

const form = document.querySelector<HTMLFormElement>('form[data-contact]');
const status = document.querySelector<HTMLElement>('[data-status]');
const button = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
const widget = document.querySelector('.cf-turnstile') ?? undefined;
const fields = { email: '#contact-email', topic: '#contact-topic', message: '#contact-message' } as const;
const field = (name: keyof typeof fields) => document.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(fields[name]);

/** Says how the send ended, scrolling only if needed. The page's scroll-padding keeps it clear of the top bar and tab bar. */
function finish(text: string) {
  if (!status) return;
  status.textContent = text;
  status.scrollIntoView({ block: 'nearest' });
}

// Arriving from the 404 page's "Tell us about a broken link": the topic is chosen and the missing
// address (the page the Learner came from) starts the message.
const params = new URLSearchParams(location.search);
const topic = field('topic');
if (topic instanceof HTMLSelectElement && [...topic.options].some((o) => o.value === params.get('topic'))) topic.value = params.get('topic') ?? '';
const message = field('message');
if (params.get('about') === 'broken-link' && message && !message.value) message.value = `${t('contact.brokenLink', { url: document.referrer || '' })}\n\n`;

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  for (const name of Object.keys(fields) as (keyof typeof fields)[]) {
    field(name)?.removeAttribute('aria-invalid');
    field(name)?.removeAttribute('aria-describedby');
  }
  status?.setAttribute('aria-live', 'polite');
  const email = field('email')?.value.trim() ?? '';
  if (button) button.disabled = true;
  if (status) status.textContent = t('contact.sending');
  try {
    const res = await fetch('/api/contact', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-turnstile-token': window.turnstile?.getResponse(widget) ?? '' },
      body: JSON.stringify({ email, topic: field('topic')?.value, message: field('message')?.value ?? '' }),
    });
    if (res.ok) {
      form.reset();
      finish(t('contact.sent', { email }));
      return;
    }
    const body = (await res.json().catch(() => ({}))) as { code?: string; fields?: string[] };
    if (body.code === 'BAD_REQUEST') {
      const bad = (body.fields ?? []).filter((f): f is keyof typeof fields => f in fields);
      const first = bad[0] && field(bad[0]);
      if (status && first) {
        // Moving to the field reads the reason as its description, so the live region stays quiet:
        // it would say the same thing twice. Already in that field, nothing is read, so it speaks.
        if (document.activeElement !== first) status.setAttribute('aria-live', 'off');
        // The text goes in before the focus, so its height can't push the focused field out of view.
        status.textContent = t('contact.error.fields');
        for (const name of bad) {
          field(name)?.setAttribute('aria-invalid', 'true');
          field(name)?.setAttribute('aria-describedby', status.id);
        }
        first.focus();
        return;
      }
    }
    finish(
      t(
        body.code === 'BAD_REQUEST' ? 'contact.error.fields' : body.code === 'TURNSTILE_FAILED' ? 'contact.error.turnstile' : body.code === 'TOO_MANY' ? 'contact.error.tooMany' : 'contact.error.generic',
      ),
    );
  } catch {
    finish(t('contact.error.generic'));
  } finally {
    if (button) button.disabled = false;
    if (widget) window.turnstile?.reset(widget);
  }
});
if (button) button.disabled = false;
