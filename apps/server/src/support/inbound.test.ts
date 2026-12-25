import { describe, expect, it } from 'vitest';
import { ANSWER_LIMIT, answerText, bareAddress, isAutomatic, replyAddresses } from './inbound.ts';

const mail = (text: string | null, over = {}) => ({ from: 'a@example.org', text, html: null, headers: {}, attachments: [], ...over });

describe('Support reply addresses', () => {
  const { of, find } = replyAddresses('secret');
  it('lead back to their own conversation, in any case or form', () => {
    expect(find(['x@example.org', of(12)])).toBe(12);
    expect(find([`hwdojo support <${of(12).toUpperCase()}>`])).toBe(12);
  });
  it('cannot be guessed, moved to another conversation or used with another secret', () => {
    expect(find([of(12).replace('+12.', '+13.')])).toBeNull();
    expect(find([replyAddresses('other').of(12)])).toBeNull();
    expect(find(['support@mail.hwdojo.com', 'reply+12@mail.hwdojo.com', `${of(12)}.example.org`])).toBeNull();
  });
});

describe('the text of an answer', () => {
  it('leaves out our quoted message', () => {
    expect(answerText(mail('It works now.\r\n\r\nOn Sat, 26 Dec 2026 at 10:00, hwdojo support\r\n<support@mail.hwdojo.com> wrote:\r\n\r\n> Reload.\r\n>\r\n> > Blank.\r\n'))).toBe('It works now.');
  });
  it('keeps everything when words follow or sit between quotes', () => {
    const inline = '> Which browser?\nFirefox\n> Which Lab?\nUART';
    expect(answerText(mail(inline))).toBe(inline);
    expect(answerText(mail('On the Bench I see this:\n\nnothing'))).toBe('On the Bench I see this:\n\nnothing');
    expect(answerText(mail('> only a quote'))).toBe('> only a quote');
  });
  it('reads HTML when there is no text, names attachments and has a limit', () => {
    expect(answerText(mail(null, { html: '<p>Hi <b>there</b></p>' }))).toBe('Hi there');
    expect(answerText(mail('See this', { attachments: [{ filename: 'a.png' }, { filename: null }] }))).toBe('See this\n\n[Attached, not kept here: a.png, unnamed]');
    expect(answerText(mail(null))).toBe('(No text)');
    expect(answerText(mail('a\0b'))).toBe('ab');
    expect(answerText(mail('x'.repeat(ANSWER_LIMIT + 5)))).toMatch(/x\n\n\[Cut short\]$/);
  });
});

it('tells automatic answers from people', () => {
  expect(isAutomatic({ 'Auto-Submitted': 'auto-replied' })).toBe(true);
  expect(isAutomatic({ Precedence: 'bulk' })).toBe(true);
  expect(isAutomatic({ 'auto-submitted': 'no', from: 'a@example.org' })).toBe(false);
  expect(isAutomatic(null)).toBe(false);
  expect(bareAddress('A Person <A@Example.org>')).toBe('a@example.org');
  expect(bareAddress('a@example.org')).toBe('a@example.org');
});
