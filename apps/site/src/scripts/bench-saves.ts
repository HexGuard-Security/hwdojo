/**
 * Saves met Steps, each with its own request and retries, and reports one status for all of them:
 * "saved" only when no Step is outstanding. No DOM here, so it can be tested on its own.
 */
export type SaveStatus = 'saved' | 'saving' | 'saveRetry' | 'saveFailed';

const ATTEMPTS = 4;

export class StepSaves {
  /** Every Step not yet stored, with its own status. */
  private unsaved = new Map<string, Exclude<SaveStatus, 'saved'>>();
  /** Steps with a request in flight or a retry waiting, so no Step is ever sent twice at once. */
  private active = new Set<string>();
  private shown: SaveStatus | null = null;
  private lab: string;
  private show: (status: SaveStatus) => void;

  constructor(lab: string, show: (status: SaveStatus) => void, connection: Pick<EventTarget, 'addEventListener'> = window) {
    this.lab = lab;
    this.show = show;
    connection.addEventListener('online', () => {
      for (const slug of this.failed()) void this.save(slug);
    });
  }

  /** `quiet` keeps a failed Step's message up until the Step is stored. */
  async save(slug: string, quiet = false): Promise<void> {
    if (this.active.has(slug)) return;
    this.active.add(slug);
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      if (!quiet) this.set(slug, 'saving');
      if (await this.send(slug)) {
        this.active.delete(slug);
        this.unsaved.delete(slug);
        this.report();
        // The server is answering again. Each success stores one more Step, so this can't loop forever.
        for (const other of this.failed()) void this.save(other, true);
        return;
      }
      if (attempt === ATTEMPTS) break;
      if (!quiet) this.set(slug, 'saveRetry');
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
    this.active.delete(slug);
    this.set(slug, 'saveFailed');
  }

  private async send(slug: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/labs/${encodeURIComponent(this.lab)}/steps/${encodeURIComponent(slug)}/met`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private failed(): string[] {
    return [...this.unsaved].filter(([, status]) => status === 'saveFailed').map(([slug]) => slug);
  }

  private set(slug: string, status: Exclude<SaveStatus, 'saved'>): void {
    this.unsaved.set(slug, status);
    this.report();
  }

  /** The worst outstanding status wins. Repeats are dropped, so a screen reader hears each change once. */
  private report(): void {
    const outstanding = [...this.unsaved.values()];
    const status = (['saveFailed', 'saveRetry', 'saving'] as const).find((s) => outstanding.includes(s)) ?? 'saved';
    if (status === this.shown) return;
    this.shown = status;
    this.show(status);
  }
}
