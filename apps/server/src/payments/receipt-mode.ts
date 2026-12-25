import { checkFields, type ReceiptField, type ReceiptMode } from './receipt.ts';

/**
 * Reads which Receipt to draw from RECEIPT_MODE and RECEIPT_GST_FIELDS. With neither set it's 'before-gst'.
 *
 * Not connected: only tests use this. config.ts, main.ts and checkout must not call it until Receipts are
 * issued, because a mistake in a setting nothing uses yet must not stop the live server.
 *
 * The labels and values need professional approval before they are set. An error names the setting and the
 * problem but never repeats what was in it, since errors end up in logs.
 */
export function receiptModeFrom(env: NodeJS.ProcessEnv): ReceiptMode {
  const type = env.RECEIPT_MODE ?? 'before-gst';
  const json = env.RECEIPT_GST_FIELDS;
  if (type === 'before-gst') {
    // Even an empty value: it's unclear which of the two settings was meant.
    if (json !== undefined) throw new Error('RECEIPT_GST_FIELDS is set but RECEIPT_MODE is not after-gst');
    return { type };
  }
  if (type !== 'after-gst') throw new Error('RECEIPT_MODE must be before-gst or after-gst');
  if (!json?.trim()) throw new Error('RECEIPT_MODE=after-gst needs RECEIPT_GST_FIELDS');

  const fields = parseFields(json);
  try {
    checkFields(fields);
  } catch (error) {
    throw new Error(`RECEIPT_GST_FIELDS: ${(error as Error).message}`, { cause: error });
  }
  return { type, fields };
}

/** Checks the shape only; `checkFields` has the rules for the text. */
function parseFields(json: string): ReceiptField[] {
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch {
    // The parser's own message quotes the text, so it's left out.
    throw new Error('RECEIPT_GST_FIELDS is not valid JSON');
  }
  if (!Array.isArray(list)) throw new Error('RECEIPT_GST_FIELDS must be a JSON list');
  list.forEach((field, i) => {
    if (!isField(field)) throw new Error(`RECEIPT_GST_FIELDS: field ${i + 1} must have exactly "label" and "value", both text`);
  });
  return list as ReceiptField[];
}

function isField(field: unknown): field is ReceiptField {
  if (typeof field !== 'object' || field === null || Object.keys(field).length !== 2) return false;
  const { label, value } = field as Partial<ReceiptField>;
  return typeof label === 'string' && typeof value === 'string';
}
