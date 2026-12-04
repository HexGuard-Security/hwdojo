import type { GradedQuestion } from '@hwdojo/content';

export type Answer = string | string[];

export interface QuestionResult {
  id: string;
  correct: boolean;
  explanation: string;
}

export interface Grade {
  /** Every question answered correctly in this one submission. */
  passed: boolean;
  results: QuestionResult[];
}

/** Short answers match after normalising case and whitespace. */
export const normaliseShort = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

export function isCorrect(question: GradedQuestion, answer: Answer | undefined): boolean {
  if (answer === undefined) return false;
  switch (question.kind) {
    case 'single':
      return typeof answer === 'string' && answer === question.answer;
    case 'multiple': {
      if (!Array.isArray(answer)) return false;
      const given = new Set(answer);
      return given.size === question.answer.length && question.answer.every((a) => given.has(a));
    }
    case 'short':
      return typeof answer === 'string' && question.accepted.map(normaliseShort).includes(normaliseShort(answer));
  }
}

/**
 * Whether a saved answer still fits the question as it is now (#147): after an edit is Published,
 * answers to removed questions, or of the wrong shape for a question whose kind changed, are left
 * out rather than shown against the wrong question.
 */
export function fitsQuestion(question: GradedQuestion, answer: Answer): boolean {
  return question.kind === 'multiple' ? Array.isArray(answer) && answer.every((a) => typeof a === 'string') : typeof answer === 'string';
}

/** Grades a whole submission. Every explanation is returned, right or wrong: this is learning, not an exam. */
export function grade(questions: GradedQuestion[], answers: Record<string, Answer>): Grade {
  const results = questions.map((q) => ({ id: q.id, correct: isCorrect(q, answers[q.id]), explanation: q.explanation }));
  return { passed: results.every((r) => r.correct), results };
}
