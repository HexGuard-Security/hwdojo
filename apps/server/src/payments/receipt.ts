import { formatDate, formatMoney } from '@hwdojo/shared/format';

/*
 * The PDF Receipt for an INR Purchase (ADR 0004). Nothing uses this yet.
 *
 * It only draws the document. It doesn't calculate tax, choose a rate or write any legal wording: after GST
 * registration the caller supplies those labels and values, once they have been professionally approved.
 */

/**
 * "HWD-2026-0001". Past 9999 the number simply gets longer.
 *
 * This only formats. It doesn't allocate: giving out numbers with no gaps or repeats needs the database,
 * and is later work.
 */
export function formatReceiptNumber(year: number, sequence: number): string {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) throw new RangeError(`Receipt year must have four digits, got ${year}`);
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new RangeError(`Receipt sequence must be a positive whole number, got ${sequence}`);
  return `HWD-${year}-${String(sequence).padStart(4, '0')}`;
}

export interface ReceiptField {
  label: string;
  value: string;
}

/** Before GST registration the page says "Not a tax invoice"; after it, `fields` are printed as given. */
export type ReceiptMode = { type: 'before-gst' } | { type: 'after-gst'; fields: ReceiptField[] };

export interface ReceiptInput {
  /** From `formatReceiptNumber`. */
  number: string;
  /** Printed as the date in India, where these payments are made. */
  paidAt: Date;
  /** From content/legal/seller.yaml. */
  seller: { legalName: string; tradingAs: string; city: string; state: string; country: string };
  buyerEmail: string;
  months: number;
  amountPaise: number;
  paymentReference: string;
  mode: ReceiptMode;
}

// A4 in points, with y measured up from the bottom of the page.
const PAGE = { width: 595, height: 842, margin: 56 };
const VALUE_X = 200;

/** Makes a one-page PDF. The same input always gives the same bytes. Long values wrap; a page too full throws. */
export function receiptPdf(input: ReceiptInput): Uint8Array {
  const { number, paidAt, seller, buyerEmail, months, amountPaise, paymentReference, mode } = input;
  if (!/^HWD-\d{4}-\d{4,}$/.test(number)) throw new Error('Receipt number must come from formatReceiptNumber');
  if (!Number.isSafeInteger(months) || months < 1) throw new RangeError(`Pass length must be a positive whole number of months, got ${months}`);
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 1) throw new RangeError(`Receipt amount must be a positive whole number of paise, got ${amountPaise}`);
  if (mode.type === 'after-gst') checkFields(mode.fields);

  const text: string[] = [];
  let y = PAGE.height - PAGE.margin;
  /** Draws text down from `y`, wrapped to `width`, and returns the height it took. */
  const draw = (x: number, width: number, size: number, value: string) => {
    const lines = wrap(toWinAnsi(value), size, width);
    const leading = size * 1.4;
    lines.forEach((line, i) => text.push(`BT /F1 ${size} Tf ${x} ${(y - size - i * leading).toFixed(2)} Td (${escape(line)}) Tj ET`));
    return lines.length * leading;
  };
  const line = (size: number, value: string) => {
    y -= draw(PAGE.margin, PAGE.width - 2 * PAGE.margin, size, value);
  };
  const row = ({ label, value }: ReceiptField) => {
    const labelHeight = draw(PAGE.margin, VALUE_X - PAGE.margin - 12, 11, label);
    y -= Math.max(labelHeight, draw(VALUE_X, PAGE.width - PAGE.margin - VALUE_X, 11, value)) + 6;
  };

  line(24, 'Receipt');
  if (mode.type === 'before-gst') line(12, 'Not a tax invoice');
  y -= 18;
  line(12, seller.legalName);
  line(11, `Trading as ${seller.tradingAs}`);
  line(11, [seller.city, seller.state, seller.country].join(', '));
  y -= 18;
  row({ label: 'Receipt number', value: number });
  row({ label: 'Payment date', value: formatDate(paidAt, 'Asia/Kolkata') });
  row({ label: 'Buyer', value: buyerEmail });
  row({ label: 'Item', value: `${months}-month Pass` });
  row({ label: 'Amount paid', value: formatMoney(amountPaise, 'INR', 'code') });
  row({ label: 'Payment reference', value: paymentReference });
  if (mode.type === 'after-gst') {
    y -= 12;
    mode.fields.forEach(row);
  }
  // Leaving something off a Receipt silently would be worse than not making it.
  if (y < PAGE.margin) throw new Error('Receipt does not fit on one page');

  return pdf(`Receipt ${number}`, text.join('\n'));
}

/** The rules for the fields, shared with receipt-mode.ts. The errors never repeat a label or value. */
export function checkFields(fields: ReceiptField[] | undefined): void {
  if (!fields?.length) throw new Error('A Receipt after GST registration needs its approved fields, and none were supplied');
  for (const [i, { label, value }] of fields.entries()) {
    if (!label?.trim() || !value?.trim()) throw new Error('A Receipt after GST registration has a field with no label or no value');
    // These are printed as given, so a stand-in character is not good enough. Each is drawn on its own, so checked on its own.
    if ([label, value].some((text) => [...text.normalize('NFC')].some((c) => winAnsiCode(c) === null))) throw new Error(`Receipt field ${i + 1} has a character the font cannot show`);
  }
}

// ---- Text ----

/** WinAnsiEncoding's 0x80 to 0x9F; a space marks a code it doesn't use. The rest matches Latin-1. */
const WIN_ANSI_HIGH = '€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ';

function winAnsiCode(char: string): number | null {
  if (/^\s$/.test(char)) return 0x20;
  const code = char.codePointAt(0)!;
  if ((code > 0x20 && code < 0x7f) || (code > 0xa0 && code <= 0xff)) return code;
  const high = WIN_ANSI_HIGH.indexOf(char);
  return high < 0 ? null : 0x80 + high;
}

/** The font's codes for some text. Any white space becomes a space; a character the font can't show becomes "?". */
function toWinAnsi(value: string): number[] {
  return [...value.normalize('NFC')].map((c) => winAnsiCode(c) ?? 0x3f);
}

/** Helvetica's widths for codes 0x20 to 0x7E, in thousandths of the font size. */
const WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
/** Used for every other character: none is wider, so a line can only come out shorter than it could be. */
const WIDEST = 1015;

/** Breaks at spaces where it can, and inside a word (a long email address) where it can't. */
function wrap(codes: number[], size: number, maxWidth: number): number[][] {
  const lines: number[][] = [];
  let line: number[] = [];
  let width = 0;
  const widthOf = (code: number) => ((WIDTHS[code - 0x20] ?? WIDEST) * size) / 1000;
  for (const code of codes) {
    // A space may hang over the edge, where it can't be seen. The second pass is for a word that still doesn't fit.
    while (code !== 0x20 && line.length > 0 && width + widthOf(code) > maxWidth) {
      const cut = line.lastIndexOf(0x20) + 1 || line.length;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
      width = line.reduce((sum, c) => sum + widthOf(c), 0);
    }
    line.push(code);
    width += widthOf(code);
  }
  return [...lines, line];
}

/** A PDF string's contents: brackets and backslashes escaped, and anything outside ASCII written in octal. */
function escape(codes: number[]): string {
  return codes.map((c) => (c > 0x7e ? `\\${c.toString(8)}` : String.fromCharCode(c).replace(/[()\\]/, '\\$&'))).join('');
}

// ---- File ----

/** `title` must be plain ASCII. Everything written here is ASCII, so string offsets are byte offsets. */
function pdf(title: string, content: string): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Lang (en) /ViewerPreferences << /DisplayDocTitle true >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    // No creation date: it would make the same Receipt differ each time.
    `<< /Title (${title}) >>`,
  ];
  let file = '%PDF-1.7\n';
  const offsets = objects.map((body, i) => {
    const offset = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = file.length;
  // Each entry must be exactly 20 bytes, including the space before the line break.
  const entries = ['0000000000 65535 f \n', ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
  file += `xref\n0 ${objects.length + 1}\n${entries}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(file);
}
