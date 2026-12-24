import type { BenchCommand, BenchEvent } from '@hwdojo/bench';

/**
 * The SWD side of the Bench page: the probe's status and buttons, the Downloads
 * menu (the Bench's files, in memory, never uploaded) and the Dump viewer (hex
 * and strings over a file; never live memory). Files are the probe's dumps, plus
 * files the Learner opens from their computer or patches here: those go to the
 * Worker, so the probe's flash write_image can program them.
 */
const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');
const hex = (n: number, width = 8) => `0x${(n >>> 0).toString(16).padStart(width, '0')}`;
const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);
const ROWS = 16;
const PAGE = ROWS * 16;
/** The most characters of one string its button shows. */
const STRING_SHOWN = 200;

interface Dump {
  /** The name in Downloads: the Tool's file name plus when it was made. */
  file: string;
  /** The name the Learner gave it (what Checks see). */
  name: string;
  address: number;
  data: Uint8Array;
  url: string;
}

/** "ram.bin" made at 14:05:09 on 2 Dec 2026 → "ram-20261202-140509.bin". */
export function timestamped(name: string, when: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${when.getFullYear()}${p(when.getMonth() + 1)}${p(when.getDate())}-${p(when.getHours())}${p(when.getMinutes())}${p(when.getSeconds())}`;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)}-${stamp}${name.slice(dot)}` : `${name}-${stamp}`;
}

/** "02 00 0a ff", "02000aff" or "0x02 0x00" → bytes; null unless it's whole hex pairs (1 to 4096 of them). */
export function parseHexBytes(text: string): Uint8Array | null {
  const digits = text.replace(/0x/gi, '').replace(/[\s,]+/g, '');
  if (!digits || digits.length % 2 || digits.length > 8192 || !/^[0-9a-f]+$/i.test(digits)) return null;
  return Uint8Array.from(digits.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

/** "0x1000", "1000" or " 1F00 " → the address, always read as hex; null for anything else. */
export function parseAddress(text: string): number | null {
  const digits = /^(?:0x)?([0-9a-f]+)$/i.exec(text.trim())?.[1];
  return digits ? Number.parseInt(digits, 16) : null;
}

/** The name a patched copy of a file gets: config.bin → config-patched.bin (patching that again keeps the name). */
export function patchedName(name: string): string {
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  return base.endsWith('-patched') ? name : `${base}-patched${ext}`.slice(-64);
}

/** A file name the Bench accepts (letters, digits, dots, dashes, underscores; at most 64). */
export function benchFileName(name: string): string {
  const clean = name.replace(/[^\w.-]+/g, '_').replace(/^\.+/, '');
  return (clean || 'file.bin').slice(-64);
}

/** Bytes as text, a chunk at a time: one call with every byte of a long run as an argument throws a RangeError. */
function asText(data: Uint8Array): string {
  let text = '';
  for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192));
  return text;
}

/** Runs of 4+ printable ASCII characters, with where they start. */
export function strings(data: Uint8Array, base: number, max = Infinity): { address: number; text: string }[] {
  const out: { address: number; text: string }[] = [];
  let start = -1;
  for (let i = 0; i <= data.length; i++) {
    const b = data[i];
    const printable = b !== undefined && b >= 0x20 && b < 0x7f;
    if (printable && start < 0) start = i;
    if (!printable && start >= 0) {
      if (i - start >= 4) out.push({ address: base + start, text: asText(data.subarray(start, i)) });
      start = -1;
      if (out.length >= max) break;
    }
  }
  return out;
}

/** The first `max` strings, and whether the data holds more than those. */
export function firstStrings(data: Uint8Array, base: number, max = 300): { found: { address: number; text: string }[]; more: boolean } {
  const found = strings(data, base, max + 1);
  return { found: found.slice(0, max), more: found.length > max };
}

/** A search of a dump and where it matched (-1: nowhere). */
export interface DumpSearch {
  data: Uint8Array;
  needle: string;
  xorKey: number;
  at: number;
}

/** The match after `last` (then the first again) when the same bytes, text and key are searched again; otherwise the first match. */
export function findNext(data: Uint8Array, text: string, xorKey: number, last: DumpSearch | null): DumpSearch {
  const needle = text.toLowerCase();
  let haystack = '';
  for (let i = 0; i < data.length; i += 8192) haystack += String.fromCharCode(...data.subarray(i, i + 8192).map((b) => b ^ xorKey));
  haystack = haystack.toLowerCase();
  // Compare the bytes by identity: a replacement dump can have the same name.
  const repeated = last?.data === data && last.needle === needle && last.xorKey === xorKey;
  let at = haystack.indexOf(needle, repeated ? last.at + 1 : 0);
  if (at < 0) at = haystack.indexOf(needle);
  return { data, needle, xorKey, at };
}

export function setUpDebug(opts: {
  send(command: BenchCommand): void;
  announce(text: string): void;
  strings: Record<string, string>;
  /** The Learner downloaded a file: Checks can see it. */
  onDownload(name: string): void;
}): { handle(events: BenchEvent[]): void; reset(): void; dispose(): void } {
  const { send, announce } = opts;
  const t = (k: string, v: Record<string, string> = {}) => fill(opts.strings[k] ?? k, v);
  const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel);

  // ---- The probe panel ----
  const status = $<HTMLElement>('[data-swd-status]');
  const buttons = new Map([...document.querySelectorAll<HTMLButtonElement>('[data-swd]')].map((b) => [b.dataset.swd ?? '', b]));
  for (const [command, button] of buttons) button.addEventListener('click', () => send({ type: 'tool-input', tool: 'swd-probe', text: command }));
  const showProbe = (connected: boolean, halted: boolean, idcode: number | null) => {
    const text = !connected ? t('tools.swdIdle') : t(halted ? 'tools.swdHalted' : 'tools.swdRunning', { idcode: hex(idcode ?? 0) });
    if (status && status.textContent !== text) {
      status.textContent = text;
      announce(text);
    }
    const halt = buttons.get('halt');
    const resume = buttons.get('resume');
    if (halt) halt.disabled = !connected || halted;
    if (resume) resume.disabled = !connected || !halted;
  };

  // ---- The SPI flash programmer's buttons: the same commands as its console ----
  let reads = 0;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-spi]')) {
    button.addEventListener('click', () => {
      const read = button.dataset.spi === 'read';
      if (read) reads += 1;
      send({ type: 'tool-input', tool: 'spi-programmer', text: read ? `flashrom -p ch341a_spi -r dump${reads}.bin` : 'flashrom -p ch341a_spi' });
    });
  }

  // ---- Downloads ----
  const dumps: Dump[] = [];
  const toggle = $<HTMLButtonElement>('[data-downloads-toggle]');
  const menu = $<HTMLElement>('[data-downloads-menu]');
  const list = $<HTMLElement>('[data-downloads-list]');
  const empty = $<HTMLElement>('[data-downloads-empty]');
  const setOpen = (open: boolean) => {
    if (!menu || !toggle) return;
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle?.addEventListener('click', () => setOpen(menu?.hidden === true));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu && !menu.hidden) {
      setOpen(false);
      toggle?.focus();
    }
  });
  document.addEventListener('click', (e) => {
    if (menu && !menu.hidden && !(e.target as Element).closest('[data-downloads]')) setOpen(false);
  });
  const renderDownloads = () => {
    if (toggle) toggle.textContent = dumps.length ? t('tools.downloadsCount', { count: String(dumps.length) }) : t('tools.downloads');
    if (empty) empty.hidden = dumps.length > 0;
    list?.replaceChildren(
      ...dumps.map((d) => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = d.url;
        a.download = d.file;
        a.textContent = `${d.file} · ${size(d.data.length)}`;
        a.setAttribute('aria-label', t('tools.downloadItem', { name: d.file, size: size(d.data.length) }));
        a.addEventListener('click', () => opts.onDownload(d.name));
        li.append(a);
        return li;
      }),
    );
  };

  // ---- The Dump viewer ----
  const viewerEmpty = $<HTMLElement>('[data-dump-empty]');
  const viewerBody = $<HTMLElement>('[data-dump-body]');
  const pick = $<HTMLSelectElement>('[data-dump-pick]');
  const hexView = $<HTMLElement>('[data-dump-hex]');
  const viewStatus = $<HTMLElement>('[data-dump-status]');
  /** Why the file just chosen was not opened: outside the viewer's body, so it shows with no file loaded too. */
  const openProblem = $<HTMLElement>('[data-dump-open-problem]');
  const stringList = $<HTMLElement>('[data-dump-strings]');
  const stringsNote = $<HTMLElement>('[data-dump-strings-note]');
  let current: Dump | null = null;
  let offset = 0;
  /** XOR key for the text column, strings and search (0: none), to read obfuscated data. */
  let xorKey = 0;
  let mark: { from: number; to: number } | null = null;
  /** The bytes just patched, to mark when their file comes back from the Worker. */
  let pendingMark: { name: string; from: number; to: number } | null = null;
  const say = (text: string) => {
    if (viewStatus) viewStatus.textContent = text;
    announce(text);
  };

  /** Where a typed address falls in this dump; null, after saying why, when it is not hex or is outside. */
  const offsetIn = (dump: Dump, typed: string): number | null => {
    const target = parseAddress(typed);
    if (target === null) {
      say(t('tools.dumpBadAddress'));
      return null;
    }
    const rel = target - dump.address;
    if (rel >= 0 && rel < dump.data.length) return rel;
    // As typed, but always with 0x, so it reads as hex like the range beside it.
    const address = typed.trim().replace(/^(0x)?/i, '0x');
    say(t('tools.dumpOutside', { address, start: hex(dump.address), end: hex(dump.address + dump.data.length - 1) }));
    return null;
  };

  const showOpenProblem = (text: string) => {
    if (!openProblem) return;
    openProblem.textContent = text;
    openProblem.hidden = !text;
  };

  const renderHex = () => {
    if (!current || !hexView) return;
    const { data, address } = current;
    offset = Math.max(0, Math.min(offset, Math.max(0, data.length - 1)));
    offset -= offset % 16;
    const rows: (string | HTMLElement)[] = [];
    for (let row = offset; row < Math.min(data.length, offset + PAGE); row += 16) {
      const bytes = [...data.subarray(row, row + 16)];
      const line = document.createElement('span');
      const cells = bytes.map((b, i) => {
        const s = b.toString(16).padStart(2, '0');
        const at = row + i;
        return mark && at >= mark.from && at < mark.to ? `[${s}]` : s;
      });
      const ascii = bytes.map((raw) => raw ^ xorKey).map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');
      line.textContent = `${hex(address + row)}  ${cells.join(' ').padEnd(16 * 3 - 1)}  ${ascii}\n`;
      if (mark && mark.from < row + 16 && mark.to > row) {
        const m = document.createElement('mark');
        m.textContent = line.textContent;
        rows.push(m);
      } else rows.push(line);
    }
    hexView.replaceChildren(...rows);
    if (viewStatus) {
      viewStatus.textContent = t('tools.dumpShowing', {
        start: hex(address + offset),
        end: hex(address + Math.min(data.length, offset + PAGE) - 1),
        name: current.file,
      });
    }
  };
  const renderStrings = () => {
    if (stringsNote) stringsNote.hidden = true;
    if (!current || !stringList) return;
    const { found, more } = firstStrings(xorKey ? current.data.map((b) => b ^ xorKey) : current.data, current.address);
    if (stringsNote && more) {
      stringsNote.textContent = t('tools.dumpStringsCut', { count: String(found.length) });
      stringsNote.hidden = false;
    }
    stringList.replaceChildren(
      ...(found.length
        ? found.map((s) => {
            const li = document.createElement('li');
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = `${hex(s.address)}  ${s.text.length > STRING_SHOWN ? `${s.text.slice(0, STRING_SHOWN)}…` : s.text}`;
            b.addEventListener('click', () => {
              offset = s.address - (current?.address ?? 0);
              mark = { from: offset, to: offset + s.text.length };
              renderHex();
              hexView?.focus();
            });
            li.append(b);
            return li;
          })
        : [Object.assign(document.createElement('li'), { textContent: t('tools.dumpNoStrings') })]),
    );
  };
  const show = (dump: Dump | null) => {
    current = dump;
    offset = 0;
    mark = null;
    if (viewerEmpty) viewerEmpty.hidden = !!dump;
    if (viewerBody) viewerBody.hidden = !dump;
    if (pick && dump) pick.value = dump.name;
    renderHex();
    renderStrings();
  };
  pick?.addEventListener('change', () => show(dumps.find((d) => d.name === pick.value) ?? null));
  $('[data-dump-prev]')?.addEventListener('click', () => {
    offset -= PAGE;
    mark = null;
    renderHex();
  });
  $('[data-dump-next]')?.addEventListener('click', () => {
    if (current && offset + PAGE < current.data.length) offset += PAGE;
    mark = null;
    renderHex();
  });
  $<HTMLFormElement>('[data-dump-goto]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!current) return;
    const rel = offsetIn(current, $<HTMLInputElement>('#dump-goto')?.value ?? '');
    if (rel === null) return;
    offset = rel;
    mark = { from: rel, to: rel + 1 };
    renderHex();
  });
  let lastFind: DumpSearch | null = null;
  $<HTMLFormElement>('[data-dump-search]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!current) return;
    const needle = $<HTMLInputElement>('#dump-search')?.value ?? '';
    if (!needle) return;
    lastFind = findNext(current.data, needle, xorKey, lastFind);
    const { at } = lastFind;
    const text = at < 0 ? t('tools.dumpNotFound') : t('tools.dumpFound', { address: hex(current.address + at) });
    if (at >= 0) {
      offset = at;
      mark = { from: at, to: at + needle.length };
      renderHex();
    }
    if (viewStatus) viewStatus.textContent = text;
    announce(text);
  });

  // XOR: the text column, the strings and search read every byte XOR the key (the hex stays as stored).
  $<HTMLFormElement>('[data-dump-xor]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = ($<HTMLInputElement>('#dump-xor')?.value ?? '').trim();
    const key = raw === '' ? 0 : /^(0x)?[0-9a-f]{1,2}$/i.test(raw) ? Number.parseInt(raw.replace(/^0x/i, ''), 16) : Number.NaN;
    if (Number.isNaN(key)) return say(t('tools.dumpXorBad'));
    xorKey = key;
    renderHex();
    renderStrings();
    say(key ? t('tools.dumpXorOn', { key: `0x${key.toString(16).padStart(2, '0')}` }) : t('tools.dumpXorOff'));
  });

  // Open a file from the Learner's computer: it stays in this tab, like every Bench file.
  const opener = $<HTMLInputElement>('[data-dump-open]');
  opener?.addEventListener('change', async () => {
    const chosen = opener.files?.[0];
    opener.value = '';
    if (!chosen) return;
    showOpenProblem('');
    const name = benchFileName(chosen.name);
    if (chosen.size === 0 || chosen.size > 2 * 1024 * 1024) {
      const text = t(chosen.size === 0 ? 'tools.openEmpty' : 'tools.openTooBig', { name });
      showOpenProblem(text);
      announce(text);
      return;
    }
    send({ type: 'add-file', name, source: 'opened', address: 0, data: new Uint8Array(await chosen.arrayBuffer()) });
  });

  // Patch a copy: the same bytes with some changed, saved under a new name.
  $<HTMLFormElement>('[data-dump-patch]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!current) return;
    const bytes = parseHexBytes($<HTMLInputElement>('#patch-bytes')?.value ?? '');
    if (!bytes) return say(t('tools.patchBadBytes'));
    const rel = offsetIn(current, $<HTMLInputElement>('#patch-address')?.value ?? '');
    if (rel === null) return;
    if (rel + bytes.length > current.data.length) return say(t('tools.patchOutside', { start: hex(current.address), end: hex(current.address + current.data.length - 1) }));
    const data = current.data.slice();
    data.set(bytes, rel);
    const name = patchedName(current.name);
    pendingMark = { name, from: rel, to: rel + bytes.length };
    send({ type: 'add-file', name, source: 'patched', address: current.address, data });
    say(t('tools.patched', { name, address: hex(current.address + rel) }));
  });

  const addDump = (e: Extract<BenchEvent, { type: 'artifact' }>) => {
    const file = timestamped(e.name, new Date());
    const url = URL.createObjectURL(new Blob([new Uint8Array(e.data)], { type: 'application/octet-stream' }));
    // A new dump of the same name replaces the older file.
    const old = dumps.findIndex((d) => d.name === e.name);
    if (old >= 0) URL.revokeObjectURL(dumps.splice(old, 1)[0]?.url ?? '');
    const dump: Dump = { file, name: e.name, address: e.address, data: e.data, url };
    dumps.push(dump);
    showOpenProblem('');
    renderDownloads();
    if (pick) {
      pick.replaceChildren(...dumps.map((d) => Object.assign(document.createElement('option'), { value: d.name, textContent: `${d.name} (${hex(d.address)}, ${size(d.data.length)})` })));
    }
    show(dump);
    if (pendingMark?.name === e.name) {
      // Back from the Worker: show the patched bytes, keeping the confirmation already announced.
      offset = pendingMark.from;
      mark = { from: pendingMark.from, to: pendingMark.to };
      pendingMark = null;
      renderHex();
      return;
    }
    if (e.tool === 'opened') say(t('tools.opened', { name: e.name }));
    else announce(t('tools.newFile', { name: file }));
  };

  const clear = () => {
    for (const d of dumps) URL.revokeObjectURL(d.url);
    dumps.length = 0;
    renderDownloads();
    pick?.replaceChildren();
    pendingMark = null;
    showOpenProblem('');
    show(null);
    setOpen(false);
  };

  renderDownloads();
  return {
    handle(events) {
      for (const e of events) {
        if (e.type === 'debug') showProbe(e.connected, e.halted, e.idcode);
        else if (e.type === 'artifact') addDump(e);
      }
    },
    reset() {
      clear();
      showProbe(false, false, null);
    },
    dispose: clear,
  };
}
