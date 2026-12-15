/** /invite: posts to /api/invite (Turnstile token in a header) and says what happens next. */
declare global {
  interface Window {
    turnstile?: { getResponse(el?: Element): string | undefined; reset(el?: Element): void };
  }
}

const MESSAGES = {
  sending: 'Sending…',
  sent: 'Thanks! Your invite is on its way to the crew. We will reply to {email}.',
  fields: 'Please check the highlighted fields.',
  turnstile: 'The spam check did not pass. Please try again.',
  tooMany: 'Too many messages from here for now. Please try again in an hour, or email hello@hw101.me.',
  generic: 'Something went wrong. Please try again, or email hello@hw101.me.',
};
const FIELDS = ['name', 'email', 'event', 'when', 'where', 'message'] as const;

const form = document.querySelector<HTMLFormElement>('form[data-invite]');
const status = document.querySelector<HTMLElement>('[data-status]');
const button = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
const widget = document.querySelector('.cf-turnstile') ?? undefined;
const field = (name: string) => form?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`) ?? null;

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  for (const name of FIELDS) field(name)?.removeAttribute('aria-invalid');
  const values = Object.fromEntries(FIELDS.map((name) => [name, field(name)?.value.trim() ?? '']));
  if (button) button.disabled = true;
  if (status) status.textContent = MESSAGES.sending;
  try {
    const res = await fetch('/api/invite', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-turnstile-token': window.turnstile?.getResponse(widget) ?? '' },
      body: JSON.stringify({ ...values, when: values.when || undefined, where: values.where || undefined }),
    });
    if (res.ok) {
      form.reset();
      if (status) status.textContent = MESSAGES.sent.replace('{email}', values.email ?? '');
      return;
    }
    const body = (await res.json().catch(() => ({}))) as { code?: string; fields?: string[] };
    if (body.code === 'INVALID') {
      const bad = (body.fields ?? []).filter((f) => (FIELDS as readonly string[]).includes(f));
      for (const name of bad) field(name)?.setAttribute('aria-invalid', 'true');
      if (bad[0]) field(bad[0])?.focus();
    }
    if (status) status.textContent = body.code === 'INVALID' ? MESSAGES.fields : body.code === 'TURNSTILE_FAILED' ? MESSAGES.turnstile : body.code === 'TOO_MANY' ? MESSAGES.tooMany : MESSAGES.generic;
  } catch {
    if (status) status.textContent = MESSAGES.generic;
  } finally {
    if (button) button.disabled = false;
    if (widget) window.turnstile?.reset(widget);
  }
});
if (button) button.disabled = false;

export {};
