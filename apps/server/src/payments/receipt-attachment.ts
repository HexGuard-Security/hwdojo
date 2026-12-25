import type { EmailAttachment } from '../email/mailer.ts';
import { receiptPdf, type ReceiptInput } from './receipt.ts';

/** Render first so receiptPdf validates the allocated number before it becomes a filename. */
export function receiptAttachment(input: ReceiptInput): EmailAttachment {
  const receipt = { ...input };
  const content = receiptPdf(receipt);
  return { filename: `${receipt.number}.pdf`, contentType: 'application/pdf', content };
}
