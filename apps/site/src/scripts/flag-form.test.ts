// @vitest-environment jsdom
import { t } from '@hwdojo/shared';
import { beforeEach, expect, it, vi } from 'vitest';
import { setUpFlagForms } from './flag-form.ts';

const FLAG = 'hwdojo{made_up}';
const request = vi.fn<typeof fetch>();
const accepted = vi.fn();
/** Values the native `disabled` property was given; the pending state must never use it. */
const nativeDisabled = vi.fn();

beforeEach(() => {
  request.mockReset();
  accepted.mockReset();
  nativeDisabled.mockReset();
  vi.stubGlobal('fetch', request);
  document.addEventListener('hwdojo:flag-accepted', accepted);
  return () => {
    document.removeEventListener('hwdojo:flag-accepted', accepted);
    expect(nativeDisabled).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  };
});

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function flagForm(value = FLAG) {
  const flagMessages = {
    'flag.checking': t('flag.checking'),
    'flag.correct': t('flag.correct'),
    'flag.wrong': t('flag.wrong'),
    'flag.limited': t('flag.limited', { seconds: '{seconds}' }),
  };
  const failureMessages = {
    'failure.offline': t('failure.offline'),
    'failure.session': t('failure.session'),
    'failure.signIn': t('failure.signIn'),
    'failure.other': t('failure.other'),
  };
  document.body.innerHTML = `
    <button id="other">Next</button>
    <form data-flag-form data-lab="made-up-lab" hidden novalidate>
      <div data-flag-complete hidden>${t('flag.complete')}</div>
      <input name="flag" type="text">
      <button type="submit">${t('flag.submit')}</button>
      <p role="alert" data-flag-result></p>
    </form>
    <script type="application/json" id="flag-messages">${JSON.stringify(flagMessages)}</script>
    <script type="application/json" id="failure-messages">${JSON.stringify(failureMessages)}</script>`;
  const form = document.querySelector('form')!;
  const input = form.querySelector('input')!;
  const button = form.querySelector('button')!;
  const other = document.querySelector<HTMLButtonElement>('#other')!;
  const result = form.querySelector('[data-flag-result]')!;
  const complete = form.querySelector<HTMLElement>('[data-flag-complete]')!;
  Object.defineProperty(button, 'disabled', { get: () => button.hasAttribute('disabled'), set: nativeDisabled });
  input.value = value;
  setUpFlagForms(false);
  const pending = () => button.getAttribute('aria-disabled') === 'true';
  const settled = () => vi.waitFor(() => expect(button.hasAttribute('aria-disabled')).toBe(false));
  return { form, input, button, other, result, complete, pending, settled };
}

it('keeps focus on Submit Flag while checking and after a correct Flag', async () => {
  const { button, result, complete, pending, settled } = flagForm();
  const response = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(response.promise);
  button.focus();
  button.click();
  expect(pending()).toBe(true);
  expect(button.hasAttribute('disabled')).toBe(false);
  expect(result.textContent).toBe(t('flag.checking'));
  expect(document.activeElement).toBe(button);

  response.resolve(answer({ correct: true }));
  await settled();
  expect(result.textContent).toBe(t('flag.correct'));
  expect(complete.hidden).toBe(false);
  expect(accepted).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(button);
});

it('leaves focus on a control chosen while a correct Flag was checked', async () => {
  const { button, other, complete, settled } = flagForm();
  const response = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(response.promise);
  button.focus();
  button.click();
  other.focus();
  response.resolve(answer({ correct: true }));
  await settled();
  expect(complete.hidden).toBe(false);
  expect(document.activeElement).toBe(other);
});

it('sends one request for repeat presses and Enter in the field, and never reloads the page', async () => {
  const { form, input, button, settled } = flagForm();
  const response = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(response.promise);
  button.click();
  button.click();
  // Pressing Enter in the field submits the form without a press on the button.
  input.focus();
  const enter = new SubmitEvent('submit', { bubbles: true, cancelable: true });
  form.dispatchEvent(enter);
  expect(enter.defaultPrevented).toBe(true);
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/labs/made-up-lab/flag', expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ flag: FLAG }),
  }));

  response.resolve(answer({ correct: true }));
  await settled();
  expect(request).toHaveBeenCalledOnce();
  expect(accepted).toHaveBeenCalledOnce();
});

it('focuses and selects the field after a wrong Flag, then accepts another try', async () => {
  const { input, button, result, settled } = flagForm();
  request.mockResolvedValueOnce(answer({ correct: false })).mockResolvedValueOnce(answer({ correct: true }));
  button.focus();
  button.click();
  await settled();
  expect(result.textContent).toBe(t('flag.wrong'));
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe(FLAG);
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, FLAG.length]);
  expect(accepted).not.toHaveBeenCalled();

  button.click();
  await settled();
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.textContent).toBe(t('flag.correct'));
});

it.each([
  ['a 429', () => Promise.resolve(answer({ retryAfterSeconds: 30 }, 429)), t('flag.limited', { seconds: '30' })],
  ['an ended session', () => Promise.resolve(answer({}, 401)), `${t('failure.session')} ${t('failure.signIn')}`],
  ['a 500', () => Promise.resolve(answer({}, 500)), t('failure.other')],
  ['a network failure', () => Promise.reject(new TypeError('Failed to fetch')), t('failure.offline')],
])('keeps the Flag and focus after %s, and the button works again', async (_, respond, message) => {
  const { input, button, result, complete, settled } = flagForm();
  request.mockImplementationOnce(respond).mockResolvedValueOnce(answer({ correct: true }));
  button.focus();
  button.click();
  await settled();
  expect(result.textContent).toBe(message);
  expect(input.value).toBe(FLAG);
  expect(document.activeElement).toBe(button);
  expect(complete.hidden).toBe(true);

  button.click();
  await settled();
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.textContent).toBe(t('flag.correct'));
});

it('moves focus to the field and sends nothing for an empty Flag', () => {
  const { input, button, result, pending } = flagForm('  ');
  button.focus();
  button.click();
  expect(document.activeElement).toBe(input);
  expect(request).not.toHaveBeenCalled();
  expect(pending()).toBe(false);
  expect(result.textContent).toBe('');
});
