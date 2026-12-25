import { describe, expect, it } from 'vitest';
import type { Db } from '../db.ts';
import { sinkMailer } from '../email/sink.ts';
import { receiptAttachment } from './receipt-attachment.ts';
import { receiptModeFrom } from './receipt-mode.ts';
import { receiptPdf, type ReceiptInput } from './receipt.ts';

// Everything here is made up, including the labels and values used after GST registration.
const input = (change: Partial<ReceiptInput> = {}): ReceiptInput => ({
  number: 'HWD-2026-0001',
  paidAt: new Date('2026-12-01T10:00:00Z'),
  seller: { legalName: 'Example Seller Limited', tradingAs: 'example', city: 'Sampletown', state: 'Samplestate', country: 'India' },
  buyerEmail: 'learner@example.com',
  months: 3,
  amountPaise: 149900,
  paymentReference: 'pay_synthetic_1',
  mode: { type: 'before-gst' },
  ...change,
});

describe('Receipt attachment', () => {
  it.each([
    receiptModeFrom({ RECEIPT_MODE: 'before-gst' }),
    receiptModeFrom({ RECEIPT_MODE: 'after-gst', RECEIPT_GST_FIELDS: JSON.stringify([{ label: 'Example field', value: 'Synthetic value' }]) }),
  ])('keeps the exact $type PDF bytes', async (mode) => {
    const receipt = input({ number: 'HWD-2026-10001', mode });
    const attachment = receiptAttachment(receipt);
    expect(attachment).toEqual({ filename: 'HWD-2026-10001.pdf', contentType: 'application/pdf', content: receiptPdf(receipt) });
    expect(new TextDecoder().decode(attachment.content).includes('Not a tax invoice')).toBe(mode.type === 'before-gst');

    // The sink keeps only the message in the outbox.
    const rows: unknown[] = [];
    const db = { insert: () => ({ values: async (row: unknown) => void rows.push(row) }) } as unknown as Db;
    const email = { to: receipt.buyerEmail, kind: 'receipt', subject: 'Example', text: 'Example', html: '<p>Example</p>' };
    await sinkMailer(db).send({ ...email, attachments: [attachment] });
    expect(rows).toEqual([email]);
  });

  it.each(['../HWD-2026-0001', 'HWD-2026-0001\r\n', 'HWD-2026-123', 'HWD-2026-0001.pdf'])('rejects malformed number %j', (number) => {
    expect(() => receiptAttachment(input({ number }))).toThrow('Receipt number must come from formatReceiptNumber');
  });
});
