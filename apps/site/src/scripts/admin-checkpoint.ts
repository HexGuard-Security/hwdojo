/**
 * A Lesson's Checkpoint, edited below the page text (spec #139, ticket #147; #137 decided it is a
 * structured section, not a document node). Questions: single answer, several answers, or a short
 * typed answer; each with its options and right answer(s), or accepted answers, and an explanation.
 * Question and option ids stay as they are while their words change, so Learners' saved answers
 * keep matching; a question whose kind changes gets a new id, so an old answer never fits it wrongly.
 */
export type Kind = 'single' | 'multiple' | 'short';
export interface Question {
  id: string;
  kind: Kind;
  prompt: string;
  options?: { id: string; text: string }[];
  answer?: string | string[];
  accepted?: string[];
  explanation: string;
}
export type Checkpoint = { questions: Question[] } | null;

interface Options {
  root: HTMLElement;
  initial: Checkpoint;
  readOnly: boolean;
  t(key: string, vars?: Record<string, string>): string;
  onChange(): void;
  announce(message: string): void;
  toast(message: string, action?: { label: string; run(): void }): void;
}

const rand = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => (b % 36).toString(36)).join('') + Date.now().toString(36).slice(-2);
const newId = (prefix: string) => `${prefix}-${rand()}`;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('aria-') || k.startsWith('data-') || k === 'for' || k === 'role') node.setAttribute(k, String(v));
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...children);
  return node;
};

export function mountCheckpoint(opts: Options) {
  const { t } = opts;
  let questions: Question[] = structuredClone(opts.initial?.questions ?? []);
  let uid = 0;
  const fieldId = () => `cp-${++uid}`;
  const changed = () => opts.onChange();

  const button = (label: string, run: () => void, props: Record<string, unknown> = {}) => {
    const b = el('button', { type: 'button', className: 'button small', textContent: label, disabled: opts.readOnly, ...props });
    b.addEventListener('click', run);
    return b;
  };
  const labelled = (text: string, control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, hint?: string) => {
    control.id = fieldId();
    const wrap = el('div', { className: 'cp-field' }, el('label', { for: control.id, textContent: text }), control);
    if (hint) {
      const h = el('p', { className: 'cp-hint', id: `${control.id}-hint`, textContent: hint });
      control.setAttribute('aria-describedby', h.id);
      wrap.append(h);
    }
    return wrap;
  };
  const text = (value: string, on: (v: string) => void, multi = false, max = 2000) => {
    const input = multi ? el('textarea', { rows: 3, value, maxLength: max, readOnly: opts.readOnly }) : el('input', { type: 'text', value, maxLength: max, readOnly: opts.readOnly });
    input.addEventListener('input', () => {
      on(input.value);
      changed();
    });
    return input;
  };
  /** Re-draws, then puts focus back where the writer was (by a data-focus key). */
  const redraw = (focusKey?: string) => {
    draw();
    if (focusKey) opts.root.querySelector<HTMLElement>(`[data-focus="${focusKey}"]`)?.focus();
  };
  const move = <T>(list: T[], i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= list.length) return false;
    [list[i], list[j]] = [list[j]!, list[i]!];
    return true;
  };

  const setKind = (q: Question, kind: Kind) => {
    if (q.kind === kind) return;
    const options = q.options && q.options.length ? q.options : [{ id: newId('o'), text: '' }, { id: newId('o'), text: '' }];
    const first = Array.isArray(q.answer) ? q.answer[0] : q.answer;
    Object.assign(q, { id: newId('q'), kind });
    if (kind === 'short') {
      q.accepted = q.accepted?.length ? q.accepted : [''];
      delete q.options;
      delete q.answer;
    } else {
      q.options = options;
      q.answer = kind === 'multiple' ? (first ? [first] : []) : (first ?? '');
      delete q.accepted;
    }
  };

  const questionView = (q: Question, qi: number) => {
    const n = String(qi + 1);
    const box = el('fieldset', { className: 'cp-question' }, el('legend', { textContent: t('checkpoint.question', { n }) }));
    const kind = el('select', { disabled: opts.readOnly, 'data-focus': `kind-${q.id}` });
    for (const k of ['single', 'multiple', 'short'] as const) kind.append(el('option', { value: k, textContent: t(`checkpoint.kind.${k}`), selected: q.kind === k }));
    kind.addEventListener('change', () => {
      setKind(q, kind.value as Kind);
      changed();
      redraw(`kind-${q.id}`);
    });
    box.append(labelled(t('checkpoint.kind'), kind), labelled(t('checkpoint.prompt'), text(q.prompt, (v) => (q.prompt = v), true)));

    if (q.kind === 'short') {
      const list = el('fieldset', { className: 'cp-list' }, el('legend', { textContent: t('checkpoint.accepted') }), el('p', { className: 'cp-hint', textContent: t('checkpoint.acceptedHint') }));
      const accepted = (q.accepted ??= []);
      accepted.forEach((a, ai) => {
        const input = text(a, (v) => (accepted[ai] = v), false, 200);
        input.setAttribute('aria-label', t('checkpoint.acceptedN', { n: String(ai + 1) }));
        input.dataset.focus = `acc-${q.id}-${ai}`;
        list.append(
          el(
            'div',
            { className: 'cp-row' },
            input,
            button(t('checkpoint.remove'), () => {
              accepted.splice(ai, 1);
              changed();
              redraw(`add-acc-${q.id}`);
            }, { 'aria-label': t('checkpoint.removeAccepted', { n: String(ai + 1) }), disabled: opts.readOnly || accepted.length <= 1 }),
          ),
        );
      });
      list.append(
        button(t('checkpoint.addAccepted'), () => {
          accepted.push('');
          changed();
          redraw(`acc-${q.id}-${accepted.length - 1}`);
        }, { 'data-focus': `add-acc-${q.id}` }),
      );
      box.append(list);
    } else {
      const multiple = q.kind === 'multiple';
      const list = el('fieldset', { className: 'cp-list' }, el('legend', { textContent: t(multiple ? 'checkpoint.optionsMany' : 'checkpoint.optionsOne') }));
      const options = (q.options ??= []);
      const right = () => new Set(Array.isArray(q.answer) ? q.answer : q.answer ? [q.answer] : []);
      options.forEach((o, oi) => {
        const mark = el('input', { type: multiple ? 'checkbox' : 'radio', name: `right-${q.id}`, checked: right().has(o.id), disabled: opts.readOnly, 'aria-label': t('checkpoint.rightAnswer', { n: String(oi + 1) }) });
        mark.addEventListener('change', () => {
          if (multiple) {
            const set = right();
            if (mark.checked) set.add(o.id);
            else set.delete(o.id);
            q.answer = options.map((x) => x.id).filter((id) => set.has(id));
          } else q.answer = o.id;
          changed();
        });
        const input = text(o.text, (v) => (o.text = v), false, 1000);
        input.setAttribute('aria-label', t('checkpoint.optionN', { n: String(oi + 1) }));
        input.dataset.focus = `opt-${o.id}`;
        list.append(
          el(
            'div',
            { className: 'cp-row' },
            mark,
            input,
            button('↑', () => move(options, oi, -1) && (changed(), redraw(`opt-${o.id}`)), { 'aria-label': t('checkpoint.optionUp', { n: String(oi + 1) }), disabled: opts.readOnly || oi === 0 }),
            button('↓', () => move(options, oi, 1) && (changed(), redraw(`opt-${o.id}`)), { 'aria-label': t('checkpoint.optionDown', { n: String(oi + 1) }), disabled: opts.readOnly || oi === options.length - 1 }),
            button(t('checkpoint.remove'), () => {
              options.splice(oi, 1);
              if (Array.isArray(q.answer)) q.answer = q.answer.filter((id) => id !== o.id);
              else if (q.answer === o.id) q.answer = '';
              changed();
              redraw(`add-opt-${q.id}`);
            }, { 'aria-label': t('checkpoint.removeOption', { n: String(oi + 1) }), disabled: opts.readOnly || options.length <= 2 }),
          ),
        );
      });
      list.append(
        button(t('checkpoint.addOption'), () => {
          const o = { id: newId('o'), text: '' };
          options.push(o);
          changed();
          redraw(`opt-${o.id}`);
        }, { 'data-focus': `add-opt-${q.id}`, disabled: opts.readOnly || options.length >= 12 }),
      );
      box.append(list);
    }
    box.append(labelled(t('checkpoint.explanation'), text(q.explanation, (v) => (q.explanation = v), true, 4000), t('checkpoint.explanationHint')));
    box.append(
      el(
        'div',
        { className: 'cp-actions' },
        button(t('checkpoint.moveUp'), () => move(questions, qi, -1) && (changed(), redraw(`kind-${q.id}`), opts.announce(t('checkpoint.moved'))), { disabled: opts.readOnly || qi === 0, 'aria-label': t('checkpoint.moveUpN', { n }) }),
        button(t('checkpoint.moveDown'), () => move(questions, qi, 1) && (changed(), redraw(`kind-${q.id}`), opts.announce(t('checkpoint.moved'))), { disabled: opts.readOnly || qi === questions.length - 1, 'aria-label': t('checkpoint.moveDownN', { n }) }),
        button(t('checkpoint.removeQuestion'), () => {
          const before = structuredClone(questions);
          questions.splice(qi, 1);
          changed();
          redraw('add-question');
          opts.toast(t('checkpoint.removed'), {
            label: t('editor.undo'),
            run: () => {
              questions = before;
              changed();
              redraw(`kind-${q.id}`);
            },
          });
        }, { 'aria-label': t('checkpoint.removeQuestionN', { n }) }),
      ),
    );
    return box;
  };

  const draw = () => {
    uid = 0;
    const children: Node[] = questions.length ? questions.map(questionView) : [el('p', { className: 'cp-hint', textContent: t('checkpoint.none') })];
    children.push(
      button(t(questions.length ? 'checkpoint.addQuestion' : 'checkpoint.start'), () => {
        const q: Question = { id: newId('q'), kind: 'single', prompt: '', options: [{ id: newId('o'), text: '' }, { id: newId('o'), text: '' }], answer: '', explanation: '' };
        questions.push(q);
        changed();
        redraw(`kind-${q.id}`);
      }, { className: 'button', 'data-focus': 'add-question', disabled: opts.readOnly || questions.length >= 40 }),
    );
    opts.root.replaceChildren(...children);
  };
  draw();

  return {
    value: (): Checkpoint => ({ questions: structuredClone(questions) }),
  };
}
