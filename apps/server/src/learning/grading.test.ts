import type { GradedQuestion } from '@hwdojo/content';
import { describe, expect, it } from 'vitest';
import { grade, isCorrect, normaliseShort } from './grading.ts';

const single: GradedQuestion = { id: 's', kind: 'single', answer: 'gnd', explanation: 'S' };
const multiple: GradedQuestion = { id: 'm', kind: 'multiple', answer: ['tx', 'rx'], explanation: 'M' };
const short: GradedQuestion = { id: 'x', kind: 'short', accepted: ['115200', '0x2000_0000'], explanation: 'X' };

describe('isCorrect', () => {
  it('single: the one right option', () => {
    expect(isCorrect(single, 'gnd')).toBe(true);
    expect(isCorrect(single, 'tx')).toBe(false);
    expect(isCorrect(single, ['gnd'])).toBe(false);
  });

  it('multiple: exactly the right set, in any order', () => {
    expect(isCorrect(multiple, ['rx', 'tx'])).toBe(true);
    expect(isCorrect(multiple, ['tx'])).toBe(false);
    expect(isCorrect(multiple, ['tx', 'rx', 'vcc'])).toBe(false);
    expect(isCorrect(multiple, ['tx', 'tx'])).toBe(false);
  });

  it('short: ignores case and surrounding or repeated whitespace', () => {
    expect(isCorrect(short, ' 115200 ')).toBe(true);
    expect(isCorrect(short, '0X2000_0000')).toBe(true);
    expect(isCorrect(short, '115 200')).toBe(false);
    expect(normaliseShort('  A   b ')).toBe('a b');
  });

  it('an unanswered question is wrong', () => {
    expect(isCorrect(single, undefined)).toBe(false);
  });
});

describe('grade', () => {
  it('passes only when every answer is right, and always returns every explanation', () => {
    const questions = [single, multiple, short];
    expect(grade(questions, { s: 'gnd', m: ['tx', 'rx'], x: '115200' })).toEqual({
      passed: true,
      results: [
        { id: 's', correct: true, explanation: 'S' },
        { id: 'm', correct: true, explanation: 'M' },
        { id: 'x', correct: true, explanation: 'X' },
      ],
    });
    const partly = grade(questions, { s: 'gnd', m: ['tx'] });
    expect(partly.passed).toBe(false);
    expect(partly.results.map((r) => [r.id, r.correct])).toEqual([
      ['s', true],
      ['m', false],
      ['x', false],
    ]);
  });
});
