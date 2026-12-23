/** How long after a command its output still counts as the response. */
const RESPONSE_MS = 1500;
/** The shortest time between two summaries of the same port. */
const SUMMARY_MS = 3000;

const readOut = (lines: string[]) => lines.filter(Boolean).join('. ');

/**
 * Decides what the Bench says about terminal output. The page has one live region and each announcement replaces
 * the last, so a tick gives at most one text and whatever has to wait stays pending. Times are in milliseconds.
 */
export class TerminalAnnouncements {
  private readonly ports = new Map<string, { label: string; newLines: string[]; summarisedAt: number }>();
  private readonly summary: (label: string, count: number) => string;
  private response: string[] = [];
  private respondingUntil = -Infinity;

  /** `labels` names each port, in the order they are announced. */
  constructor(labels: Iterable<[port: string, label: string]>, summary: (label: string, count: number) => string) {
    for (const [port, label] of labels) this.ports.set(port, { label, newLines: [], summarisedAt: -Infinity });
    this.summary = summary;
  }

  /** The Learner sent a command. An earlier response not announced yet is kept and read out with this one. */
  commandSent(now: number) {
    this.respondingUntil = now + RESPONSE_MS;
  }

  /** A port completed these lines. */
  add(port: string, lines: string[], now: number) {
    const pending = now < this.respondingUntil ? this.response : this.ports.get(port)?.newLines;
    for (const line of lines) pending?.push(line);
  }

  /** The one text to announce now, or null for nothing. */
  next(now: number, readAloud: boolean): string | null {
    if (this.response.length && now >= this.respondingUntil) {
      const text = readOut(this.response);
      this.response = [];
      // Announced by itself: new lines wait for a later tick. A blank response has nothing to protect.
      if (text) return text;
    }
    const texts: string[] = [];
    for (const port of this.ports.values()) {
      if (port.newLines.length === 0) continue;
      if (readAloud) {
        texts.push(readOut(port.newLines));
      } else {
        if (now - port.summarisedAt < SUMMARY_MS) continue;
        texts.push(this.summary(port.label, port.newLines.length));
        port.summarisedAt = now;
      }
      port.newLines = [];
    }
    return readOut(texts) || null;
  }

  /** The Bench restarted: nothing from before is announced, and no port has to wait. */
  reset() {
    this.response = [];
    this.respondingUntil = -Infinity;
    for (const port of this.ports.values()) {
      port.newLines = [];
      port.summarisedAt = -Infinity;
    }
  }
}
