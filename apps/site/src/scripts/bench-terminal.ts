/** A character followed by a backspace (how a console erases what you typed). */
const BACKSPACED = new RegExp(`.${String.fromCharCode(8)}`, 'g');

/**
 * Adds serial output to a terminal, one element per line. `partial` is the unfinished line already on screen, if any.
 * Returns the lines this text completed and the new unfinished line.
 */
export function writeLines(el: HTMLElement, partial: string, text: string): { lines: string[]; partial: string } {
  // eslint-disable-next-line no-control-regex -- strips ANSI escape sequences (ESC [ … letter) from UART output
  const clean = (partial + text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')).replace(/\r/g, '');
  const lines = clean.split('\n');
  const rest = lines.pop() ?? '';
  const last = el.lastElementChild as HTMLElement | null;
  const open = last?.dataset.open === 'true' ? last : null;
  for (const [i, line] of lines.entries()) {
    // Only the first completed line continues the unfinished one. A later line may have the same text.
    const reused = i === 0 ? open : null;
    const div = reused ?? document.createElement('div');
    div.dataset.open = 'false';
    div.textContent = line.replace(BACKSPACED, '') || '\u00a0';
    if (!reused) el.append(div);
  }
  // The unfinished line (a prompt such as "login: ") is shown as it arrives.
  if (rest) {
    let tail = el.lastElementChild as HTMLElement | null;
    if (tail?.dataset.open !== 'true') {
      tail = document.createElement('div');
      tail.dataset.open = 'true';
      el.append(tail);
    }
    tail.textContent = rest;
  }
  return { lines, partial: rest };
}
