import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { benchFileName, findNext, firstStrings, parseHexBytes, patchedName, setUpDebug, strings, timestamped } from './bench-debug.ts';

describe('Dump viewer helpers', () => {
  it('reads new bytes as hex pairs, with or without spaces, commas or 0x', () => {
    expect(parseHexBytes('02 00 00 00')).toEqual(new Uint8Array([2, 0, 0, 0]));
    expect(parseHexBytes('0x02,0xff')).toEqual(new Uint8Array([2, 0xff]));
    expect(parseHexBytes('DEADbeef')).toEqual(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    for (const bad of ['', '2', '0g', '02 0', 'hello']) expect(parseHexBytes(bad)).toBeNull();
    expect(parseHexBytes('00'.repeat(4097))).toBeNull();
  });

  it('names patched copies once, and keeps opened names to what the Bench accepts', () => {
    expect(patchedName('config.bin')).toBe('config-patched.bin');
    expect(patchedName('config-patched.bin')).toBe('config-patched.bin');
    expect(patchedName('dump')).toBe('dump-patched');
    expect(benchFileName('my dump (1).bin')).toBe('my_dump_1_.bin');
    expect(benchFileName('../../etc/passwd')).toBe('_.._etc_passwd');
    expect(benchFileName('')).toBe('file.bin');
    expect(benchFileName(`${'a'.repeat(80)}.bin`)).toHaveLength(64);
  });

  it('timestamps download names and finds strings', () => {
    expect(timestamped('ram.bin', new Date(2026, 11, 2, 14, 5, 9))).toBe('ram-20261202-140509.bin');
    expect(strings(new TextEncoder().encode('\0\0DLCONFIG\0ab\0'), 0x1000_1000)).toEqual([{ address: 0x1000_1002, text: 'DLCONFIG' }]);
  });
});

describe('Dump search', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const data = bytes('..key..BOOT..Key..boot..');

  it('starts a new term at the beginning, even when it occurs before the previous match', () => {
    const boot = findNext(data, 'boot', 0, null);
    expect(boot.at).toBe(7);
    expect(findNext(data, 'key', 0, boot).at).toBe(2);
  });

  it('goes to the next match when a term is repeated in any case, then wraps to the first', () => {
    const first = findNext(data, 'key', 0, null);
    const second = findNext(data, 'KEY', 0, first);
    const wrapped = findNext(data, 'key', 0, second);
    expect([first.at, second.at, wrapped.at]).toEqual([2, 13, 2]);
  });

  it('reports no match, however often it is repeated, and then finds the first match of another term', () => {
    const none = findNext(data, 'uart', 0, findNext(data, 'boot', 0, null));
    expect(none.at).toBe(-1);
    expect(findNext(data, 'uart', 0, none).at).toBe(-1);
    expect(findNext(data, 'key', 0, none).at).toBe(2);
  });

  it('starts again in another dump, even one with the same bytes', () => {
    const last = findNext(data, 'key', 0, null);
    expect(findNext(bytes('key..key..key'), 'key', 0, last).at).toBe(0);
    expect(findNext(data.slice(), 'key', 0, last).at).toBe(2);
  });

  it('starts again when the XOR key changes, and repeats under the same key', () => {
    // Plain "aa" at 4; under key 0x72, "aa" at 0 and 8.
    const mixed = new Uint8Array([0x13, 0x13, 0, 0, 0x61, 0x61, 0, 0, 0x13, 0x13]);
    const plain = findNext(mixed, 'aa', 0, null);
    expect(plain.at).toBe(4);
    const keyed = findNext(mixed, 'aa', 0x72, plain);
    expect(keyed.at).toBe(0);
    expect(findNext(mixed, 'aa', 0x72, keyed).at).toBe(8);
  });
});

/** A file holding this many strings: "s000", "s001" and so on, each ended by a zero byte. */
const withStrings = (count: number) => new TextEncoder().encode(Array.from({ length: count }, (_, i) => `s${String(i).padStart(3, '0')}\0`).join(''));

describe('First strings of a dump', () => {
  it('says more exist only when there is at least one past the limit', () => {
    const texts = (count: number) => {
      const { found, more } = firstStrings(withStrings(count), 0, 3);
      return { texts: found.map((s) => s.text), more };
    };
    expect(texts(0)).toEqual({ texts: [], more: false });
    expect(texts(2)).toEqual({ texts: ['s000', 's001'], more: false });
    expect(texts(3)).toEqual({ texts: ['s000', 's001', 's002'], more: false });
    expect(texts(4)).toEqual({ texts: ['s000', 's001', 's002'], more: true });
  });

  it('does not count bytes too short to be a string after the last one listed', () => {
    const data = new Uint8Array([...withStrings(3), ...new TextEncoder().encode('abc\0')]);
    expect(firstStrings(data, 0, 3).more).toBe(false);
  });

  it('stops at 300 unless told otherwise', () => {
    expect(firstStrings(withStrings(300), 0)).toMatchObject({ found: { length: 300 }, more: false });
    expect(firstStrings(withStrings(301), 0)).toMatchObject({ found: { length: 300 }, more: true });
  });
});

/** The few parts of an element the strings list uses, so these tests need no browser. */
class FakeElement {
  hidden = false;
  textContent = '';
  value = '';
  children: unknown[] = [];
  listeners = new Map<string, (e: unknown) => void>();
  addEventListener(type: string, listener: (e: unknown) => void) {
    this.listeners.set(type, listener);
  }
  fire(type: string) {
    this.listeners.get(type)?.({ preventDefault: () => undefined });
  }
  append(...children: unknown[]) {
    this.children.push(...children);
  }
  replaceChildren(...children: unknown[]) {
    this.children = children;
  }
}

describe('Note above a shortened strings list', () => {
  const text = 'Showing the first {count} strings.';
  let note: FakeElement;
  let list: FakeElement;
  let pick: FakeElement;
  let xorForm: FakeElement;
  let xorInput: FakeElement;
  let announced: string[];
  let debug: ReturnType<typeof setUpDebug>;
  const add = (name: string, data: Uint8Array) => debug.handle([{ type: 'artifact', tool: 'opened', name, address: 0, data } as Parameters<typeof debug.handle>[0][number]]);

  beforeEach(() => {
    [note, list, pick, xorForm, xorInput] = [new FakeElement(), new FakeElement(), new FakeElement(), new FakeElement(), new FakeElement()];
    note.hidden = true;
    const page: Record<string, FakeElement> = {
      '[data-dump-strings-note]': note,
      '[data-dump-strings]': list,
      '[data-dump-pick]': pick,
      '[data-dump-xor]': xorForm,
      '#dump-xor': xorInput,
    };
    vi.stubGlobal('document', {
      querySelector: (sel: string) => page[sel] ?? null,
      querySelectorAll: () => [],
      addEventListener: () => undefined,
      createElement: () => new FakeElement(),
    });
    announced = [];
    debug = setUpDebug({ send: () => undefined, announce: (said) => announced.push(said), strings: { 'tools.dumpStringsCut': text }, onDownload: () => undefined });
  });
  afterEach(() => {
    debug.dispose();
    vi.unstubAllGlobals();
  });

  it('shows for 301 strings, not for 300 or none, and is not announced', () => {
    add('none.bin', withStrings(0));
    expect(note.hidden).toBe(true);
    add('full.bin', withStrings(300));
    expect(note.hidden).toBe(true);
    add('long.bin', withStrings(301));
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe('Showing the first 300 strings.');
    expect(list.children).toHaveLength(300);
    expect(announced).not.toContain(note.textContent);
  });

  it('follows the file picked, the XOR key and a restart', () => {
    add('short.bin', withStrings(2));
    add('long.bin', withStrings(301));
    pick.value = 'short.bin';
    pick.fire('change');
    expect(note.hidden).toBe(true);
    pick.value = 'long.bin';
    pick.fire('change');
    expect(note.hidden).toBe(false);

    // Under 0x80 none of these bytes is readable.
    xorInput.value = '0x80';
    xorForm.fire('submit');
    expect(note.hidden).toBe(true);
    xorInput.value = '';
    xorForm.fire('submit');
    expect(note.hidden).toBe(false);

    debug.reset();
    expect(note.hidden).toBe(true);
  });
});
