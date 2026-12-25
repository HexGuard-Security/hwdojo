import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formatReceiptNumber, receiptPdf, type ReceiptInput, type ReceiptMode } from './receipt.ts';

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
const afterGst = (...fields: [string, string][]): ReceiptMode => ({ type: 'after-gst', fields: fields.map(([label, value]) => ({ label, value })) });
const source = (change?: Partial<ReceiptInput>) => Buffer.from(receiptPdf(input(change))).toString('latin1');

interface PdfText {
  str: string;
  width: number;
  transform: number[];
}
interface PdfDocument {
  numPages: number;
  getMetadata(): Promise<{ info: { Title?: string; Language?: string } }>;
  getPage(n: number): Promise<{ view: number[]; getTextContent(): Promise<{ items: PdfText[] }> }>;
}
// The site's own PDF reader, borrowed so that the server needs no new dependency.
const pdfjsPath = createRequire(new URL('../../../site/package.json', import.meta.url)).resolve('pdfjs-dist/legacy/build/pdf.mjs');
const pdfjs = (await import(pathToFileURL(pdfjsPath).href)) as { getDocument(o: object): { promise: Promise<PdfDocument> } };

/** Opens a Receipt in a real PDF reader; `stopAtErrors` makes it refuse damage it would otherwise repair. */
async function open(change?: Partial<ReceiptInput>) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(receiptPdf(input(change))), stopAtErrors: true, verbosity: 0 }).promise;
  const page = await doc.getPage(1);
  const items = (await page.getTextContent()).items.filter((i) => i.str.trim());
  return { doc, page, items, lines: items.map((i) => i.str) };
}

describe('Receipt number', () => {
  it('pads to four digits, then grows', () => {
    expect([1, 42, 9999, 10000, 123456].map((n) => formatReceiptNumber(2026, n))).toEqual(['HWD-2026-0001', 'HWD-2026-0042', 'HWD-2026-9999', 'HWD-2026-10000', 'HWD-2026-123456']);
  });

  it.each([0, -1, 1.5, NaN, Infinity, 2 ** 53])('refuses the sequence %s', (sequence) => {
    expect(() => formatReceiptNumber(2026, sequence)).toThrow('Receipt sequence');
  });

  it.each([0, -2026, 2026.5, NaN, 26, 10000])('refuses the year %s', (year) => {
    expect(() => formatReceiptNumber(year, 1)).toThrow('Receipt year');
  });
});

describe('Receipt PDF', () => {
  it('shows the Purchase before GST registration', async () => {
    const { doc, lines } = await open();
    expect(doc.numPages).toBe(1);
    expect(lines).toEqual([
      'Receipt',
      'Not a tax invoice',
      'Example Seller Limited',
      'Trading as example',
      'Sampletown, Samplestate, India',
      ...['Receipt number', 'HWD-2026-0001'],
      ...['Payment date', '1 Dec 2026'],
      ...['Buyer', 'learner@example.com'],
      ...['Item', '3-month Pass'],
      ...['Amount paid', 'INR 1,499'],
      ...['Payment reference', 'pay_synthetic_1'],
    ]);
  });

  it('prints the supplied fields as given after GST registration', async () => {
    const mode = afterGst(['Made-up label', 'Made-up value 1'], ['Another label', '(x)  50%']);
    const { lines } = await open({ mode });
    expect(lines).not.toContain('Not a tax invoice');
    expect(lines.slice(-4)).toEqual(['Made-up label', 'Made-up value 1', 'Another label', '(x) 50%']);
    // The reader folds double spaces; the file keeps them.
    expect(source({ mode })).toContain('(\\(x\\)  50%)');
  });

  it('refuses a Receipt after GST registration without usable fields', () => {
    expect(() => receiptPdf(input({ mode: afterGst() }))).toThrow('none were supplied');
    expect(() => receiptPdf(input({ mode: { type: 'after-gst' } as ReceiptMode }))).toThrow('none were supplied');
    expect(() => receiptPdf(input({ mode: afterGst(['Label', ' ']) }))).toThrow('no label or no value');
    expect(() => receiptPdf(input({ mode: afterGst(['', 'Value']) }))).toThrow('no label or no value');
    expect(() => receiptPdf(input({ mode: afterGst(['Label', '₹1']) }))).toThrow('cannot show');
  });

  it('writes the amount by code, with paise only when there are some', () => {
    expect(source()).toContain('(INR 1,499)');
    expect(source({ amountPaise: 149950 })).toContain('(INR 1,499.50)');
  });

  it('uses the date in India', () => {
    expect(source({ paidAt: new Date('2026-12-31T18:29:59Z') })).toContain('(31 Dec 2026)');
    expect(source({ paidAt: new Date('2026-12-31T18:30:00Z') })).toContain('(1 Jan 2027)');
  });

  it('refuses a bad number, amount, Pass length or date', () => {
    for (const number of ['HWD-2026-1', 'HWD-2026-0001) Tj']) expect(() => receiptPdf(input({ number }))).toThrow('Receipt number');
    for (const amountPaise of [0, -1, 1.5, NaN]) expect(() => receiptPdf(input({ amountPaise }))).toThrow('Receipt amount');
    for (const months of [0, -3, 1.5, NaN]) expect(() => receiptPdf(input({ months }))).toThrow('Pass length');
    expect(() => receiptPdf(input({ paidAt: new Date('nonsense') }))).toThrow(RangeError);
  });

  it('escapes brackets and backslashes', async () => {
    const paymentReference = 'a) Tj (b\\ \\) ((';
    expect(source({ paymentReference })).toContain('(a\\) Tj \\(b\\\\ \\\\\\) \\(\\()');
    expect((await open({ paymentReference })).lines).toContain(paymentReference);
  });

  it('keeps Western European characters and shows "?" for any the font lacks', async () => {
    const shown = 'Zoë “Ł” – ₹ € अ 😀 \u0007 \ud800 e\u0301 ÿ Ÿ ž';
    const { lines } = await open({ paymentReference: shown });
    expect(lines).toContain('Zoë “?” – ? € ? ? ? ? é ÿ Ÿ ž');
    expect(source({ paymentReference: shown })).toMatch(/^[\n\x20-\x7e]*$/);
  });

  it('turns line breaks and tabs into spaces', async () => {
    expect((await open({ paymentReference: 'one\ntwo\tthree' })).lines).toContain('one two three');
  });

  it.each([
    ['a very long email address', { buyerEmail: `${'w'.repeat(64)}@${'m'.repeat(185)}.com` }],
    ['a wide character after a space', { paymentReference: `i ${'W'.repeat(31)}@@@@ ${'—'.repeat(80)}` }],
    ['long seller, label and value', { seller: { ...input().seller, legalName: 'Long Example Name '.repeat(12) }, mode: afterGst(['Long label '.repeat(8), 'long value '.repeat(30)], ['Next', 'row']) }],
  ])('keeps %s on the page without losing any of it', async (_, change: Partial<ReceiptInput>) => {
    const { page, items, lines } = await open(change);
    for (const { str, width, transform } of items) {
      const [x, y] = [transform[4]!, transform[5]!];
      expect(x, str).toBeGreaterThanOrEqual(56);
      expect(x + (str.endsWith(' ') ? 0 : width), str).toBeLessThanOrEqual(page.view[2]! - 56);
      expect(y, str).toBeGreaterThanOrEqual(56);
    }
    // No two pieces of text share a place.
    expect(new Set(items.map((i) => `${i.transform[4]} ${i.transform[5]}`)).size).toBe(items.length);
    const all = lines.join('').replace(/\s/g, '');
    const expected = [change.buyerEmail, change.paymentReference, change.seller?.legalName, ...(change.mode?.type === 'after-gst' ? change.mode.fields.flatMap((f) => [f.label, f.value]) : [])];
    for (const value of expected) if (value) expect(all).toContain(value.replace(/\s/g, ''));
  });

  it('refuses to make a Receipt that runs off the bottom of the page', () => {
    expect(() => receiptPdf(input({ paymentReference: 'x '.repeat(5000) }))).toThrow('does not fit on one page');
  });

  it('sets the title and language', async () => {
    const { info } = await (await open()).doc.getMetadata();
    expect(info).toMatchObject({ Title: 'Receipt HWD-2026-0001', Language: 'en' });
  });

  it('gives the same bytes for the same input', () => {
    expect(receiptPdf(input())).toEqual(receiptPdf(input()));
    expect(receiptPdf(input())).not.toEqual(receiptPdf(input({ months: 12 })));
  });

  it.each([
    ['before', {}],
    ['after', { mode: afterGst(['Made-up label', 'Zoë (made up)']) }],
  ])('has a sound file structure %s GST registration', (_, change: Partial<ReceiptInput>) => {
    const file = source(change);
    expect(file.startsWith('%PDF-1.7\n')).toBe(true);
    expect(file.endsWith('\n%%EOF\n')).toBe(true);

    const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(file)?.[1]);
    const table = /^xref\n0 (\d+)\n((?:\d{10} \d{5} [fn] \n)+)trailer\n<< \/Size (\d+) /.exec(file.slice(xref));
    const entries = table?.[2]?.match(/.{19}\n/g) ?? [];
    expect([Number(table?.[1]), Number(table?.[3]), entries.length]).toEqual([7, 7, 7]);
    entries.slice(1).forEach((entry, i) => expect(file.slice(Number(entry.slice(0, 10)))).toMatch(new RegExp(`^${i + 1} 0 obj\n`)));

    const stream = /\/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/.exec(file);
    expect(stream?.[2]?.length).toBe(Number(stream?.[1]));
  });
});
