/* eslint-disable no-control-regex -- UART output contains ANSI escape sequences (ESC [ … letter) */
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
/** The start of an ANSI sequence whose remaining characters have not arrived yet. */
const INCOMPLETE_ANSI = /\x1b(?:\[[0-9;]*)?$/;
/* eslint-enable no-control-regex */

/** Applies backspaces in order. Each removes the character before it, if the line has one left. */
function applyBackspaces(line: string): string {
  const kept: string[] = [];
  for (const char of line) {
    if (char === '\b') kept.pop();
    else kept.push(char);
  }
  return kept.join('');
}

/**
 * Adds serial output to a terminal, one element per line. `partial` is the unfinished line already on screen, if any.
 * Returns the lines this text completed and the new unfinished line. Both keep their backspaces, and the unfinished line
 * keeps an incomplete ANSI sequence, so that later text can continue them.
 */
export function writeLines(el: HTMLElement, partial: string, text: string): { lines: string[]; partial: string } {
  const clean = (partial + text).replace(ANSI, '').replace(/\r/g, '');
  const lines = clean.split('\n');
  const rest = lines.pop() ?? '';
  const last = el.lastElementChild as HTMLElement | null;
  const open = last?.dataset.open === 'true' ? last : null;
  for (const [i, line] of lines.entries()) {
    // Only the first completed line continues the unfinished one. A later line may have the same text.
    const reused = i === 0 ? open : null;
    const div = reused ?? document.createElement('div');
    div.dataset.open = 'false';
    div.textContent = applyBackspaces(line) || '\u00a0';
    if (!reused) el.append(div);
  }
  // The unfinished line (a prompt such as "login: ") is shown as it arrives.
  if (rest) {
    const visible = applyBackspaces(rest.replace(INCOMPLETE_ANSI, ''));
    let tail = el.lastElementChild as HTMLElement | null;
    if (tail?.dataset.open !== 'true') {
      if (!visible) return { lines, partial: rest };
      tail = document.createElement('div');
      tail.dataset.open = 'true';
      el.append(tail);
    }
    tail.textContent = visible;
  }
  return { lines, partial: rest };
}
