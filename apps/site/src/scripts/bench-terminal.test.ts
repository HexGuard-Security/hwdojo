import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeLines } from './bench-terminal.ts';

/** The few parts of an element the terminal uses, so these tests need no browser. */
class FakeElement {
  dataset: Record<string, string> = {};
  textContent = '';
  children: FakeElement[] = [];
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  append(child: FakeElement) {
    this.children.push(child);
  }
}

let el: FakeElement;
let partial: string;
const write = (text: string) => {
  const written = writeLines(el as unknown as HTMLElement, partial, text);
  partial = written.partial;
  return written.lines;
};
const shown = () => el.children.map((c) => c.textContent);
const open = () => el.children.map((c) => c.dataset.open === 'true');

beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => new FakeElement() });
  el = new FakeElement();
  partial = '';
});
afterEach(() => vi.unstubAllGlobals());

describe('Terminal lines', () => {
  it('gives a repeated line its own element when the first copy completes the unfinished line', () => {
    write('ti');
    const unfinished = el.children[0];
    expect(write('ck\ntick\ntick\n')).toEqual(['tick', 'tick', 'tick']);
    expect(shown()).toEqual(['tick', 'tick', 'tick']);
    expect(el.children[0]).toBe(unfinished);
    expect(new Set(el.children).size).toBe(3);
    expect(open()).toEqual([false, false, false]);
  });

  it('keeps a repeated line in its place after a different one', () => {
    write('ti');
    write('ck\ntock\ntick\n');
    expect(shown()).toEqual(['tick', 'tock', 'tick']);
  });

  it('completes the unfinished line in place and adds different lines after it', () => {
    write('boot\nlo');
    const [boot, unfinished] = el.children;
    expect(write('ading\nready\n> ')).toEqual(['loading', 'ready']);
    expect(shown()).toEqual(['boot', 'loading', 'ready', '> ']);
    expect(el.children[0]).toBe(boot);
    expect(el.children[1]).toBe(unfinished);
    expect(open()).toEqual([false, false, false, true]);
  });

  it('shows an unfinished prompt as it arrives, then completes it in the same element', () => {
    expect(write('login: ')).toEqual([]);
    const prompt = el.children[0];
    expect(shown()).toEqual(['login: ']);
    expect(open()).toEqual([true]);
    write('ro');
    expect(shown()).toEqual(['login: ro']);
    expect(write('ot\nlogin: ')).toEqual(['login: root']);
    expect(shown()).toEqual(['login: root', 'login: ']);
    expect(el.children[0]).toBe(prompt);
    expect(open()).toEqual([false, true]);
  });

  it('adds every line when no unfinished line is on screen', () => {
    write('tick\n');
    const first = el.children[0];
    expect(write('tick\ntick\n')).toEqual(['tick', 'tick']);
    expect(shown()).toEqual(['tick', 'tick', 'tick']);
    expect(el.children[0]).toBe(first);
  });

  it('still strips ANSI codes and carriage returns, applies backspaces and keeps blank lines', () => {
    expect(write('\x1b[31mred\x1b[0m\r\n\r\nlx\bs\r\n')).toEqual(['red', '', 'lx\bs']);
    expect(shown()).toEqual(['red', '\u00a0', 'ls']);
  });
});
