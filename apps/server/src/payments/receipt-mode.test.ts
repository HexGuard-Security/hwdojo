import { describe, expect, it } from 'vitest';
import { receiptModeFrom } from './receipt-mode.ts';
import { receiptPdf, type ReceiptMode } from './receipt.ts';

// Every label and value here is made up.
const FIELDS = [
  { label: 'Made-up label B', value: 'Made-up value 2' },
  { label: 'Made-up label A', value: 'Made-up value 1' },
  { label: 'Made-up label C', value: 'Zoë (made up)' },
];
const afterGst = (fields: unknown) => ({ RECEIPT_MODE: 'after-gst', RECEIPT_GST_FIELDS: typeof fields === 'string' ? fields : JSON.stringify(fields) });

function errorFrom(env: NodeJS.ProcessEnv): Error {
  try {
    receiptModeFrom(env);
  } catch (error) {
    return error as Error;
  }
  throw new Error('Expected the settings to be refused');
}

describe('Receipt mode settings', () => {
  it('is before GST registration unless set otherwise', () => {
    expect(receiptModeFrom({})).toEqual({ type: 'before-gst' });
    expect(receiptModeFrom({ RECEIPT_MODE: 'before-gst' })).toEqual({ type: 'before-gst' });
  });

  it('keeps the fields in the order given', () => {
    expect(receiptModeFrom(afterGst(FIELDS))).toEqual({ type: 'after-gst', fields: FIELDS });
  });

  it.each(['', 'after', 'AFTER-GST', ' after-gst', 'constructor'])('refuses the unknown mode "%s"', (mode) => {
    expect(() => receiptModeFrom({ RECEIPT_MODE: mode })).toThrow('RECEIPT_MODE must be before-gst or after-gst');
  });

  it.each([undefined, '', ' '])('refuses after-gst with the fields %j', (fields) => {
    expect(() => receiptModeFrom({ RECEIPT_MODE: 'after-gst', RECEIPT_GST_FIELDS: fields })).toThrow('RECEIPT_MODE=after-gst needs RECEIPT_GST_FIELDS');
  });

  it.each([undefined, 'before-gst'])('refuses fields when the mode is %s', (mode) => {
    for (const fields of [JSON.stringify(FIELDS), '[]', '']) {
      expect(() => receiptModeFrom({ RECEIPT_MODE: mode, RECEIPT_GST_FIELDS: fields })).toThrow('RECEIPT_GST_FIELDS is set but RECEIPT_MODE is not after-gst');
    }
  });

  const good = { label: 'Made-up label', value: 'Made-up value' };
  it.each<[string, unknown, string]>([
    ['malformed JSON', '[{"label":"SECRET"', 'is not valid JSON'],
    ['text that is not JSON', 'SECRET', 'is not valid JSON'],
    ['an object instead of a list', { label: 'SECRET', value: 'SECRET' }, 'must be a JSON list'],
    ['null', 'null', 'must be a JSON list'],
    ['an empty list', [], 'none were supplied'],
    ['a blank label', [good, { label: ' ', value: 'SECRET' }], 'no label or no value'],
    ['a blank value', [good, { label: 'SECRET', value: '' }], 'no label or no value'],
    ['an extra key', [good, { ...good, SECRET: 'SECRET' }], 'field 2 must have exactly'],
    ['a missing value', [good, { label: 'SECRET' }], 'field 2 must have exactly'],
    ['a wrong key', [good, { label: 'SECRET', Value: 'SECRET' }], 'field 2 must have exactly'],
    ['a value that is not text', [good, { label: 'SECRET', value: 18 }], 'field 2 must have exactly'],
    ['a field that is not an object', [good, 'SECRET'], 'field 2 must have exactly'],
    ['a null field', [good, null], 'field 2 must have exactly'],
    ['a label the font cannot show', [good, { label: 'SECRET ₹', value: 'SECRET' }], 'field 2 has a character the font cannot show'],
    ['a value the font cannot show', [good, { label: 'SECRET', value: 'SECRET अ' }], 'field 2 has a character the font cannot show'],
    ['an accent the font cannot show alone', [good, { label: 'SECRETe', value: '\u0301SECRET' }], 'field 2 has a character the font cannot show'],
  ])('refuses %s without repeating it', (_, fields, problem) => {
    const error = errorFrom(afterGst(fields));
    expect(error.message).toContain('RECEIPT_GST_FIELDS');
    expect(error.message).toContain(problem);
    // Logs print the stack and the cause too.
    for (let e: unknown = error; e instanceof Error; e = e.cause) expect(`${e.message}\n${e.stack}`).not.toMatch(/SECRET|Made-up/);
  });

  it('gives receiptPdf a mode it can draw, before and after GST registration', () => {
    const pdf = (mode: ReceiptMode) =>
      Buffer.from(
        receiptPdf({
          number: 'HWD-2026-0001',
          paidAt: new Date('2026-12-01T10:00:00Z'),
          seller: { legalName: 'Example Seller Limited', tradingAs: 'example', city: 'Sampletown', state: 'Samplestate', country: 'India' },
          buyerEmail: 'learner@example.com',
          months: 3,
          amountPaise: 149900,
          paymentReference: 'pay_synthetic_1',
          mode,
        }),
      ).toString('latin1');

    const before = pdf(receiptModeFrom({}));
    expect(before).toContain('(Not a tax invoice)');
    expect(before).not.toContain('Made-up');

    const after = pdf(receiptModeFrom(afterGst(FIELDS)));
    expect(after).not.toContain('Not a tax invoice');
    const printed = [...after.matchAll(/\((Made-up label .)\)/g)].map((m) => m[1]);
    expect(printed).toEqual(FIELDS.map((f) => f.label));
  });
});
