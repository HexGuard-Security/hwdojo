import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { benchFileName, findNext, firstStrings, parseAddress, parseHexBytes, patchedName, setUpDebug, strings, timestamped } from './bench-debug.ts';

describe('Dump viewer helpers', () => {
  it('reads new bytes as hex pairs, with or without spaces, commas or 0x', () => {
    expect(parseHexBytes('02 00 00 00')).toEqual(new Uint8Array([2, 0, 0, 0]));
    expect(parseHexBytes('0x02,0xff')).toEqual(new Uint8Array([2, 0xff]));
    expect(parseHexBytes('DEADbeef')).toEqual(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    for (const bad of ['', '2', '0g', '02 0', 'hello']) expect(parseHexBytes(bad)).toBeNull();
    expect(parseHexBytes('00'.repeat(4097))).toBeNull();
  });

  it('reads an address as hex, with or without 0x, in either case and with spaces around it', () => {
    for (const same of ['0x1000', '1000', '0X1000', ' 1000 ', '\t0x1000\n', '00001000']) expect(parseAddress(same)).toBe(0x1000);
    for (const same of ['0x1F0a', '1f0A', '1F0A']) expect(parseAddress(same)).toBe(0x1f0a);
    expect(parseAddress('0')).toBe(0);
    expect(parseAddress('ffffffff')).toBe(0xffff_ffff);
    for (const bad of ['', '   ', '0x', 'x1000', 'hello', '10g0', '0x0x10', '10 00', '-10', '1.5', '1000h']) expect(parseAddress(bad)).toBeNull();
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

  it('returns a 2 MB printable run whole, with its address', () => {
    const [run, ...others] = strings(new Uint8Array(2 * 1024 * 1024).fill(0x41), 0x0800_0000);
    expect(others).toEqual([]);
    expect(run?.address).toBe(0x0800_0000);
    // Compared as a boolean: a failed match would print 2 MB of text.
    expect(run?.text === 'A'.repeat(2 * 1024 * 1024)).toBe(true);
  });

  it('joins a long run in order, wherever it starts and ends', () => {
    for (const length of [8191, 8192, 8193, 20_000]) {
      const text = Array.from({ length }, (_, i) => String.fromCharCode(0x20 + (i % 95))).join('');
      const found = strings(new TextEncoder().encode(`\0\0\0${text}\0next\0`), 0x1000);
      expect(found.map((s) => s.address)).toEqual([0x1003, 0x1003 + length + 1]);
      expect(found[0]?.text === text).toBe(true);
      expect(found[1]?.text).toBe('next');
    }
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
  focus() {}
  append(...children: unknown[]) {
    this.children.push(...children);
  }
  replaceChildren(...children: unknown[]) {
    this.children = children;
  }
}

describe('Strings list of the Dump viewer', () => {
  const text = 'Showing the first {count} strings.';
  let note: FakeElement;
  let list: FakeElement;
  let pick: FakeElement;
  let xorForm: FakeElement;
  let xorInput: FakeElement;
  let hexView: FakeElement;
  let announced: string[];
  let debug: ReturnType<typeof setUpDebug>;
  const add = (name: string, data: Uint8Array) => debug.handle([{ type: 'artifact', tool: 'opened', name, address: 0, data } as Parameters<typeof debug.handle>[0][number]]);

  beforeEach(() => {
    [note, list, pick, xorForm, xorInput, hexView] = [new FakeElement(), new FakeElement(), new FakeElement(), new FakeElement(), new FakeElement(), new FakeElement()];
    note.hidden = true;
    const page: Record<string, FakeElement> = {
      '[data-dump-strings-note]': note,
      '[data-dump-strings]': list,
      '[data-dump-pick]': pick,
      '[data-dump-xor]': xorForm,
      '#dump-xor': xorInput,
      '[data-dump-hex]': hexView,
    };
    vi.stubGlobal('document', {
      querySelector: (sel: string) => page[sel] ?? null,
      querySelectorAll: () => [],
      addEventListener: () => undefined,
      createElement: () => new FakeElement(),
    });
    announced = [];
    debug = setUpDebug({ send: () => undefined, announce: (said) => announced.push(said), strings: { 'tools.dumpStringsCut': text, 'tools.dumpXorOn': 'XOR {key}.' }, onDownload: () => undefined });
  });
  afterEach(() => {
    debug.dispose();
    vi.unstubAllGlobals();
  });

  it('shows its note for 301 strings, not for 300 or none, and is not announced', () => {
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

  it('keeps its note to the file picked, the XOR key and a restart', () => {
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

  /** The strings list's buttons. */
  const buttons = () => list.children.map((li) => (li as FakeElement).children[0] as FakeElement);
  /** The hex view's rows, as shown. */
  const rows = () => hexView.children.map((row) => (row as FakeElement).textContent);

  it('shows a string of up to 200 characters whole, and a longer one shortened with an ellipsis', () => {
    add('mixed.bin', new TextEncoder().encode(`\0\0BOOT\0${'a'.repeat(200)}\0${'b'.repeat(201)}\0`));
    expect(buttons().map((b) => b.textContent)).toEqual(['0x00000002  BOOT', `0x00000007  ${'a'.repeat(200)}`, `0x000000d0  ${'b'.repeat(200)}…`]);

    buttons()[0]?.fire('click');
    expect(rows()[0]).toContain('00 00 [42] [4f] [4f] [54] 00 61');
  });

  it('goes to a shortened string and marks all of it, not only the part shown', () => {
    // 240 bytes from 0x100: past the 200 shown, and inside one page of the hex view.
    const data = new Uint8Array(1024);
    data.fill(0x41, 0x100, 0x100 + 240);
    add('long.bin', data);
    buttons()[0]?.fire('click');
    expect(rows()[0]).toMatch(/^0x00000100 {2}\[41\]/);
    expect(rows().join('').match(/\[41\]/g)).toHaveLength(240);
  });

  it('lists and confirms a 2 MB erased dump under an XOR key that makes it readable', () => {
    add('erased.bin', new Uint8Array(2 * 1024 * 1024).fill(0xff));
    expect(buttons()).toEqual([undefined]);
    xorInput.value = '0xaa';
    xorForm.fire('submit');
    expect(buttons().map((b) => b.textContent)).toEqual([`0x00000000  ${'U'.repeat(200)}…`]);
    expect(announced.at(-1)).toBe('XOR 0xaa.');
  });
});

describe('Opening a file in the Dump viewer', () => {
  const LIMIT = 2 * 1024 * 1024;
  let opener: FakeElement & { files: { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }[] };
  let problem: FakeElement;
  let empty: FakeElement;
  let body: FakeElement;
  let hexView: FakeElement;
  let announced: string[];
  let sent: Parameters<Parameters<typeof setUpDebug>[0]['send']>[0][];
  let debug: ReturnType<typeof setUpDebug>;
  const add = (name: string, tool = 'opened') => debug.handle([{ type: 'artifact', tool, name, address: 0, data: new Uint8Array([1, 2, 3]) } as Parameters<typeof debug.handle>[0][number]]);
  const choose = (name: string, size: number) => {
    opener.files = [{ name, size, arrayBuffer: () => Promise.resolve(new ArrayBuffer(3)) }];
    opener.fire('change');
  };

  beforeEach(() => {
    opener = Object.assign(new FakeElement(), { files: [] });
    [problem, empty, body, hexView] = [new FakeElement(), new FakeElement(), new FakeElement(), new FakeElement()];
    // As the page starts: no message, and no file loaded.
    problem.hidden = true;
    body.hidden = true;
    const page: Record<string, FakeElement> = {
      '[data-dump-open]': opener,
      '[data-dump-open-problem]': problem,
      '[data-dump-empty]': empty,
      '[data-dump-body]': body,
      '[data-dump-hex]': hexView,
    };
    vi.stubGlobal('document', {
      querySelector: (sel: string) => page[sel] ?? null,
      querySelectorAll: () => [],
      addEventListener: () => undefined,
      createElement: () => new FakeElement(),
    });
    announced = [];
    sent = [];
    debug = setUpDebug({ send: (command) => sent.push(command), announce: (said) => announced.push(said), strings: { 'tools.openTooBig': '{name} is too big.', 'tools.openEmpty': '{name} is empty.' }, onDownload: () => undefined });
  });
  afterEach(() => {
    debug.dispose();
    vi.unstubAllGlobals();
  });

  it('shows why a file over 2 MB was not opened with no file loaded, and announces it once', () => {
    choose('big.bin', LIMIT + 1);
    expect(problem).toMatchObject({ hidden: false, textContent: 'big.bin is too big.' });
    expect(announced).toEqual(['big.bin is too big.']);
    expect(body.hidden).toBe(true);
    expect(sent).toEqual([]);
  });

  it('shows it with a file loaded, and keeps that file on screen', () => {
    add('small.bin');
    const rows = hexView.children;
    announced.length = 0;
    choose('big.bin', LIMIT + 1);
    expect(problem).toMatchObject({ hidden: false, textContent: 'big.bin is too big.' });
    expect(announced).toEqual(['big.bin is too big.']);
    expect(body.hidden).toBe(false);
    expect(empty.hidden).toBe(true);
    expect(rows).toHaveLength(1);
    expect(hexView.children).toBe(rows);
    expect(sent).toEqual([]);
  });

  it('clears it as soon as a file of exactly 2 MB is chosen, and opens that file', async () => {
    choose('big.bin', LIMIT + 1);
    choose('fits.bin', LIMIT);
    expect(problem).toMatchObject({ hidden: true, textContent: '' });
    await vi.waitFor(() => expect(sent).toMatchObject([{ type: 'add-file', name: 'fits.bin', source: 'opened' }]));
  });

  it('names only the latest file when another one is too big', () => {
    choose('big.bin', LIMIT + 1);
    choose('bigger.bin', LIMIT * 2);
    expect(problem).toMatchObject({ hidden: false, textContent: 'bigger.bin is too big.' });
  });

  it('shows why an empty file was not opened with no file loaded, and announces it once', () => {
    choose('empty.bin', 0);
    expect(problem).toMatchObject({ hidden: false, textContent: 'empty.bin is empty.' });
    expect(announced).toEqual(['empty.bin is empty.']);
    expect(body.hidden).toBe(true);
    expect(sent).toEqual([]);
  });

  it('refuses an empty file with a file loaded, and keeps that file on screen', () => {
    add('small.bin');
    const rows = hexView.children;
    announced.length = 0;
    choose('empty.bin', 0);
    expect(problem).toMatchObject({ hidden: false, textContent: 'empty.bin is empty.' });
    expect(announced).toEqual(['empty.bin is empty.']);
    expect(body.hidden).toBe(false);
    expect(empty.hidden).toBe(true);
    expect(rows).toHaveLength(1);
    expect(hexView.children).toBe(rows);
    expect(sent).toEqual([]);
  });

  it('clears the empty-file message as soon as a file of one byte is chosen, and opens that file', async () => {
    choose('empty.bin', 0);
    choose('one.bin', 1);
    expect(problem).toMatchObject({ hidden: true, textContent: '' });
    await vi.waitFor(() => expect(sent).toMatchObject([{ type: 'add-file', name: 'one.bin', source: 'opened' }]));
  });

  it('clears it when a Tool adds a file, and on a reset', () => {
    choose('big.bin', LIMIT + 1);
    add('ram.bin', 'swd-probe');
    expect(problem).toMatchObject({ hidden: true, textContent: '' });

    choose('big.bin', LIMIT + 1);
    debug.reset();
    expect(problem).toMatchObject({ hidden: true, textContent: '' });
  });
});

describe('Addresses typed in the Dump viewer', () => {
  const BAD = 'An address in hex is needed.';
  let page: Record<string, FakeElement>;
  let announced: string[];
  let sent: Parameters<Parameters<typeof setUpDebug>[0]['send']>[0][];
  let debug: ReturnType<typeof setUpDebug>;
  const el = (sel: string) => page[sel] as FakeElement;
  const rows = () => el('[data-dump-hex]').children.map((row) => (row as FakeElement).textContent);
  const status = () => el('[data-dump-status]').textContent;
  /** Opens an 8 KB file of zeros that starts at this address. */
  const open = (address: number) => {
    debug.handle([{ type: 'artifact', tool: 'opened', name: 'dump.bin', address, data: new Uint8Array(0x2000) } as Parameters<typeof debug.handle>[0][number]]);
    announced.length = 0;
  };
  const goTo = (address: string) => {
    el('#dump-goto').value = address;
    el('[data-dump-goto]').fire('submit');
  };
  const patch = (address: string, bytes = 'aa bb') => {
    el('#patch-address').value = address;
    el('#patch-bytes').value = bytes;
    el('[data-dump-patch]').fire('submit');
  };

  beforeEach(() => {
    page = Object.fromEntries(
      ['[data-dump-hex]', '[data-dump-status]', '[data-dump-goto]', '#dump-goto', '[data-dump-patch]', '#patch-address', '#patch-bytes'].map((sel) => [sel, new FakeElement()]),
    );
    vi.stubGlobal('document', {
      querySelector: (sel: string) => page[sel] ?? null,
      querySelectorAll: () => [],
      addEventListener: () => undefined,
      createElement: () => new FakeElement(),
    });
    announced = [];
    sent = [];
    debug = setUpDebug({
      send: (command) => sent.push(command),
      announce: (said) => announced.push(said),
      strings: {
        'tools.dumpBadAddress': BAD,
        'tools.dumpOutside': '{address} is outside ({start} to {end}).',
        'tools.patchOutside': 'Must fit ({start} to {end}).',
        'tools.patched': 'Saved {name} at {address}.',
      },
      onDownload: () => undefined,
    });
  });
  afterEach(() => {
    debug.dispose();
    vi.unstubAllGlobals();
  });

  it.each([
    [0, '1004', '0x00001000'],
    [0, '0x1004', '0x00001000'],
    [0x1000_0000, '10001004', '0x10001000'],
    [0x1000_0000, ' 0X10001004 ', '0x10001000'],
  ])('in a file at %i, goes to and patches the byte at "%s"', (start, typed, row) => {
    open(start);
    goTo(typed);
    expect(rows()[0]).toContain(`${row}  00 00 00 00 [00] 00`);
    expect(announced).toEqual([]);

    patch(typed);
    const data = new Uint8Array(0x2000);
    data.set([0xaa, 0xbb], 0x1004);
    expect(sent).toEqual([{ type: 'add-file', name: 'dump-patched.bin', source: 'patched', address: start, data }]);
    expect(announced).toEqual([`Saved dump-patched.bin at ${row.slice(0, -1)}4.`]);
  });

  it.each(['', '  ', '0x', 'hello', '10g0'])('asks for hex when the address is "%s", and changes nothing', (typed) => {
    open(0);
    goTo('1004');
    const before = el('[data-dump-hex]').children;
    for (const submit of [goTo, patch]) {
      announced.length = 0;
      el('[data-dump-status]').textContent = '';
      submit(typed);
      expect(status()).toBe(BAD);
      expect(announced).toEqual([BAD]);
    }
    expect(el('[data-dump-hex]').children).toBe(before);
    expect(sent).toEqual([]);
  });

  it.each([
    [0, '2000', '0x2000 is outside (0x00000000 to 0x00001fff).'],
    [0, '0x2000', '0x2000 is outside (0x00000000 to 0x00001fff).'],
    [0, '100000000', '0x100000000 is outside (0x00000000 to 0x00001fff).'],
    [0x1000_0000, '10002000', '0x10002000 is outside (0x10000000 to 0x10001fff).'],
    [0x1000_0000, '1000', '0x1000 is outside (0x10000000 to 0x10001fff).'],
  ])('in a file at %i, says "%s" is outside, and changes nothing', (start, typed, text) => {
    open(start);
    const before = el('[data-dump-hex]').children;
    for (const submit of [goTo, patch]) {
      announced.length = 0;
      el('[data-dump-status]').textContent = '';
      submit(typed);
      expect(status()).toBe(text);
      expect(announced).toEqual([text]);
    }
    expect(el('[data-dump-hex]').children).toBe(before);
    expect(sent).toEqual([]);
  });

  it('reaches the last byte, and refuses a patch that runs past it', () => {
    open(0);
    goTo('1fff');
    expect(rows()[0]).toContain('[00]');
    patch('1fff');
    expect(announced).toEqual(['Must fit (0x00000000 to 0x00001fff).']);
    expect(sent).toEqual([]);
  });
});
