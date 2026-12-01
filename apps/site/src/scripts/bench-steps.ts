/**
 * The Steps pane: Bench-only bodies and hints (from /api/labs/:lab/steps), met
 * ticks, one-at-a-time hints, and saving met Steps with retry. Shared by the
 * full Bench and the narrow read-only view.
 */
export interface StepDto {
  slug: string;
  title: string;
  html: string;
  hints: string[];
}

export interface StepStrings {
  met: string;
  showHint: string;
  hint: string;
  stepMet: string;
  saved: string;
  saving: string;
  saveRetry: string;
  saveFailed: string;
}

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');

export class StepsPane {
  private list: HTMLOListElement;
  private saved: HTMLElement | null;
  private announce: (text: string) => void;
  private strings: StepStrings;
  private lab: string;
  readonly met = new Set<string>();
  private steps: StepDto[] = [];

  constructor(root: HTMLElement, lab: string, strings: StepStrings, announce: (text: string) => void) {
    this.list = root.querySelector('ol') ?? document.createElement('ol');
    this.saved = root.querySelector('[data-saved]');
    this.lab = lab;
    this.strings = strings;
    this.announce = announce;
  }

  render(steps: StepDto[], met: string[]): void {
    this.steps = steps;
    for (const slug of met) this.met.add(slug);
    this.list.replaceChildren(...steps.map((step, i) => this.renderStep(step, i)));
  }

  private renderStep(step: StepDto, index: number): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'step';
    li.dataset.step = step.slug;
    li.dataset.met = String(this.met.has(step.slug));

    const h = document.createElement('h3');
    const tick = document.createElement('span');
    tick.className = 'tick';
    tick.setAttribute('aria-hidden', 'true');
    tick.textContent = this.met.has(step.slug) ? '✓' : String(index + 1);
    const title = document.createElement('span');
    title.textContent = step.title;
    const metLabel = document.createElement('span');
    metLabel.className = 'met-label';
    metLabel.textContent = this.strings.met;
    metLabel.hidden = !this.met.has(step.slug);
    h.append(tick, title, metLabel);

    const body = document.createElement('div');
    body.className = 'step-body';
    body.innerHTML = step.html; // Server-rendered Markdown from our own content build (raw HTML is dropped at build).

    const hints = document.createElement('ol');
    hints.className = 'hints';
    li.append(h, body, hints);

    if (step.hints.length) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'link-button';
      const label = () => fill(this.strings.showHint, { n: String(hints.childElementCount + 1), total: String(step.hints.length) });
      button.textContent = label();
      button.addEventListener('click', () => {
        const n = hints.childElementCount;
        const hint = document.createElement('li');
        hint.tabIndex = -1;
        hint.setAttribute('aria-label', fill(this.strings.hint, { n: String(n + 1) }));
        hint.textContent = step.hints[n] ?? '';
        hints.append(hint);
        hint.focus(); // The Learner asked for it, so focus moves to it.
        if (hints.childElementCount >= step.hints.length) button.remove();
        else button.textContent = label();
      });
      li.append(button);
    }
    return li;
  }

  /** Latches a met Step: tick, polite announcement (focus stays put), then save with retry. */
  markMet(slug: string): void {
    if (this.met.has(slug)) return;
    this.met.add(slug);
    const index = this.steps.findIndex((s) => s.slug === slug);
    const li = this.list.querySelector<HTMLElement>(`[data-step="${CSS.escape(slug)}"]`);
    if (li) {
      li.dataset.met = 'true';
      const tick = li.querySelector('.tick');
      if (tick) tick.textContent = '✓';
      const label = li.querySelector<HTMLElement>('.met-label');
      if (label) label.hidden = false;
    }
    this.announce(fill(this.strings.stepMet, { number: String(index + 1), title: this.steps[index]?.title ?? slug }));
    void this.save(slug);
  }

  private async save(slug: string, attempt = 1): Promise<void> {
    this.setSaved(this.strings.saving);
    try {
      const res = await fetch(`/api/labs/${encodeURIComponent(this.lab)}/steps/${encodeURIComponent(slug)}/met`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (!res.ok) throw new Error(String(res.status));
      this.setSaved(this.strings.saved);
    } catch {
      if (attempt >= 4) {
        this.setSaved(this.strings.saveFailed);
        window.addEventListener('online', () => void this.save(slug), { once: true });
        return;
      }
      this.setSaved(this.strings.saveRetry);
      setTimeout(() => void this.save(slug, attempt + 1), 500 * 2 ** attempt);
    }
  }

  private setSaved(text: string): void {
    if (this.saved) this.saved.textContent = text;
  }
}
