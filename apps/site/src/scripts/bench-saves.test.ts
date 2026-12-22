import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type SaveStatus, StepSaves } from './bench-saves.ts';
import { StepsPane } from './bench-steps.ts';

/** Steps the server refuses, by slug. Everything else is stored. */
const down = new Set<string>();
const calls: string[] = [];
const sent = (slug: string) => calls.filter((c) => c === slug).length;
const fetchStub = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
  const slug = url.split('/').at(-2)!;
  calls.push(slug);
  return new Response('{}', { status: down.has(slug) ? 503 : 200 });
});

let shown: SaveStatus[];
let connection: EventTarget;
let saves: StepSaves;

/** The waits between four attempts: 1, 2 and 4 seconds. */
const allRetries = () => vi.advanceTimersByTimeAsync(7000);
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchStub);
  fetchStub.mockClear();
  down.clear();
  calls.length = 0;
  shown = [];
  connection = new EventTarget();
  saves = new StepSaves('blink-serial', (status) => shown.push(status), connection);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('one Step', () => {
  it('is sent once and shown as saved', async () => {
    void saves.save('a');
    expect(shown).toEqual(['saving']);
    await settle();
    expect(shown).toEqual(['saving', 'saved']);
    expect(fetchStub.mock.calls).toEqual([
      ['/api/labs/blink-serial/steps/a/met', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }],
    ]);
  });

  it('is retried after 1, 2 and 4 seconds, then waits for the connection', async () => {
    down.add('a');
    void saves.save('a');
    await settle();
    expect(shown).toEqual(['saving', 'saveRetry']);
    for (const [wait, count] of [[1000, 2], [2000, 3], [4000, 4]] as const) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(sent('a')).toBe(count - 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(sent('a')).toBe(count);
    }
    expect(shown.at(-1)).toBe('saveFailed');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(sent('a')).toBe(4);

    down.clear();
    connection.dispatchEvent(new Event('online'));
    await settle();
    expect(shown.slice(-3)).toEqual(['saveFailed', 'saving', 'saved']);
    expect(sent('a')).toBe(5);
  });

  it('is retried when the request itself fails', async () => {
    fetchStub.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    void saves.save('a');
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown).toEqual(['saving', 'saveRetry', 'saving', 'saved']);
  });

  it('is never sent twice at once', async () => {
    down.add('a');
    void saves.save('a');
    void saves.save('a');
    await settle();
    void saves.save('a');
    connection.dispatchEvent(new Event('online'));
    await settle();
    expect(sent('a')).toBe(1);
  });
});

describe('several Steps', () => {
  it('keeps the failure up when another Step saves, and says saved once both are stored', async () => {
    down.add('a');
    void saves.save('a');
    await allRetries();
    void saves.save('b');
    await settle();
    expect(sent('b')).toBe(1);
    expect(sent('a')).toBe(5); // Tried again because B was stored.
    expect(shown.at(-1)).toBe('saveFailed');
    expect(shown).not.toContain('saved');

    down.clear();
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown.slice(-2)).toEqual(['saveFailed', 'saved']);
    expect(sent('a')).toBe(6);
  });

  it('does not say saved while an earlier Step is still being retried', async () => {
    down.add('a');
    void saves.save('a');
    await settle();
    void saves.save('b');
    await settle();
    expect(shown).toEqual(['saving', 'saveRetry']);
    down.clear();
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown.at(-1)).toBe('saved');
  });

  it('gives each failed Step four more attempts after a success, then stops', async () => {
    down.add('a').add('c');
    void saves.save('a');
    void saves.save('c');
    await allRetries();
    void saves.save('b');
    await vi.advanceTimersByTimeAsync(600_000);
    expect([sent('a'), sent('b'), sent('c')]).toEqual([8, 1, 8]);
    expect(shown.at(-1)).toBe('saveFailed');
  });

  it('sends each failed Step once per return of the connection, however often it failed', async () => {
    down.add('a').add('c');
    void saves.save('a');
    void saves.save('c');
    await allRetries();
    connection.dispatchEvent(new Event('online'));
    await allRetries();
    expect([sent('a'), sent('c')]).toEqual([8, 8]);

    down.clear();
    connection.dispatchEvent(new Event('online'));
    await settle();
    expect([sent('a'), sent('c')]).toEqual([9, 9]);
    expect(shown.at(-1)).toBe('saved');
  });
});

it('the Steps pane writes the shared status to its one line', async () => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('CSS', { escape: (s: string) => s });
  const line = { textContent: '' };
  const root = { querySelector: (selector: string) => (selector === '[data-saved]' ? line : { querySelector: () => null }) };
  const strings = { met: '', showHint: '', hint: '', stepMet: '', resumeCount: '', complete: '', saved: 'Saved', saving: 'Saving…', saveRetry: 'Trying again…', saveFailed: 'Not saved' };
  const pane = new StepsPane(root as unknown as HTMLElement, 'blink-serial', strings, () => {});

  down.add('a');
  pane.markMet('a');
  await allRetries();
  pane.markMet('b');
  await settle();
  expect(line.textContent).toBe('Not saved');
  down.clear();
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(1000);
  expect(line.textContent).toBe('Saved');
});
