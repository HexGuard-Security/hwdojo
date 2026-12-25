import { fixedClock } from '@hwdojo/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../db.ts';
import type { Email, EmailAttachment } from './mailer.ts';
import { recordEmails } from './record.ts';
import { FROM, REPLY_TO, resendMailer } from './resend.ts';
import { sinkMailer } from './sink.ts';
import { stagingMailer } from './staging.ts';

// Every address, key and file here is synthetic. The network call is replaced, so nothing reaches Resend.
const TO = 'synthetic.buyer@example.test';
const CONTENT_MARK = 'synthetic-file-text';
const email: Email = { to: TO, kind: 'pass-granted', subject: 'Pass time added', text: 'Hello', html: '<p>Hello</p>' };
/** What Resend is sent for that email, as it was before attachments existed. */
const plainPayload = { from: FROM, reply_to: REPLY_TO, to: TO, subject: 'Pass time added', text: 'Hello', html: '<p>Hello</p>', tags: [{ name: 'kind', value: 'pass-granted' }] };

// Every byte value, read through a view into a larger buffer: only the view's own bytes may be sent.
const every = Uint8Array.from({ length: 256 }, (_, i) => i);
const bytes = new Uint8Array([0xaa, ...new TextEncoder().encode('%PDF-1.7\n'), ...every, 0xbb]).subarray(1, -1);
const pdf: EmailAttachment = { filename: 'synthetic.pdf', contentType: 'application/pdf', content: bytes };

const fetch = vi.fn<typeof globalThis.fetch>();
beforeEach(() => {
  fetch.mockReset().mockImplementation(async () => Response.json({ id: 're_1' }));
  vi.stubGlobal('fetch', fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const sentPayload = () => {
  expect(fetch).toHaveBeenCalledOnce();
  return JSON.parse(String(fetch.mock.calls[0]![1]!.body));
};

/** A stand-in for the database: finds no Account, and remembers the rows it was given. */
function fakeDb() {
  const rows: unknown[] = [];
  const db = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
    insert: () => ({ values: async (row: unknown) => void rows.push(row) }),
  } as unknown as Db;
  return { db, rows };
}

describe('attachments through Resend', () => {
  it.each([
    ['none', email],
    ['an empty list', { ...email, attachments: [] }],
  ])('%s: the same payload as before, with no attachments key', async (_, plain) => {
    await expect(resendMailer('re_synthetic').send(plain)).resolves.toEqual({ id: 're_1', outcome: 'sent' });
    expect(sentPayload()).toStrictEqual(plainPayload);
  });

  it('sends a PDF with its name and type, its bytes unchanged', async () => {
    await resendMailer('re_synthetic').send({ ...email, attachments: [pdf] });
    const payload = sentPayload();
    expect(payload).toStrictEqual({ ...plainPayload, attachments: [{ filename: 'synthetic.pdf', content_type: 'application/pdf', content: expect.any(String) }] });
    expect([...Buffer.from(payload.attachments[0].content, 'base64')]).toEqual([...bytes]);
  });

  it.each<[string, Partial<EmailAttachment>, string]>([
    ['an empty file', { content: new Uint8Array() }, 'is empty'],
    ['an empty filename', { filename: '' }, 'has no filename'],
    ['a blank filename', { filename: '  ' }, 'has no filename'],
    ['a slash', { filename: '../a.pdf' }, 'has a path separator or control character in its filename'],
    ['a backslash', { filename: '..\\a.pdf' }, 'has a path separator or control character in its filename'],
    ['a line break', { filename: 'a\r\nb.pdf' }, 'has a path separator or control character in its filename'],
    ['a null byte', { filename: 'a\0.pdf' }, 'has a path separator or control character in its filename'],
    ['a delete character', { filename: 'a\x7f.pdf' }, 'has a path separator or control character in its filename'],
  ])('refuses %s before sending, without repeating anything private', async (_, change, why) => {
    const bad = { ...pdf, content: new TextEncoder().encode(CONTENT_MARK), ...change };
    // The whole message is compared, so it can hold no address, filename or contents.
    await expect(resendMailer('re_synthetic').send({ ...email, attachments: [pdf, bad] })).rejects.toThrow(
      expect.objectContaining({ message: `Refused pass-granted email: attachment 2 ${why}` }),
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('attachments on staging', () => {
  const staging = (db: Db) => stagingMailer(resendMailer('re_synthetic'), sinkMailer(db), [TO]);

  it('sent: an allowlisted address gets the file', async () => {
    const { db, rows } = fakeDb();
    await expect(staging(db).send({ ...email, attachments: [pdf] })).resolves.toEqual({ id: 're_1', outcome: 'sent' });
    const payload = sentPayload();
    expect(payload.subject).toBe('[staging] Pass time added');
    expect(payload.attachments).toEqual([{ filename: 'synthetic.pdf', content_type: 'application/pdf', content: Buffer.from(bytes).toString('base64') }]);
    expect(rows).toEqual([]);
  });

  it('sink: a test address is stored without the file', async () => {
    const { db, rows } = fakeDb();
    await staging(db).send({ ...email, to: 'lee@test.hwdojo.com', attachments: [pdf] });
    expect(rows).toStrictEqual([{ ...email, to: 'lee@test.hwdojo.com' }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('dropped: any other address gets nothing', async () => {
    const { db, rows } = fakeDb();
    await expect(staging(db).send({ ...email, to: 'someone@example.test', attachments: [pdf] })).resolves.toEqual({ outcome: 'dropped' });
    expect(rows).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

it('the email record keeps nothing about an attachment', async () => {
  const { db, rows } = fakeDb();
  const now = new Date('2026-12-05T09:00:00Z');
  await recordEmails(resendMailer('re_synthetic'), db, fixedClock(now)).send({ ...email, attachments: [pdf] });
  expect(sentPayload().attachments).toHaveLength(1);
  expect(rows).toStrictEqual([{ providerId: 're_1', userId: null, kind: 'pass-granted', subject: 'Pass time added', status: 'sent', sentAt: now, updatedAt: now }]);
});
