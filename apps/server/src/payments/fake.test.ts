import { describe, expect, it } from 'vitest';
import { FAKE_SIGNATURE_HEADER, fakeProvider, signFake } from './fake.ts';

const SECRET = 'test-secret';
const parse = (event: object) => {
  const body = JSON.stringify(event);
  return fakeProvider(SECRET).parseWebhook(new Request('http://internal/', { method: 'POST', body, headers: { [FAKE_SIGNATURE_HEADER]: signFake(SECRET, body) } }));
};
const completed = { eventId: 'evt-1', type: 'purchase-completed', purchaseId: 'pur_1', providerRef: 'ref-1', amountMinor: 149_900, currency: 'INR' };

describe('fake provider events', () => {
  it('a completed Purchase carries the amount and currency paid', async () => {
    expect(await parse(completed)).toEqual([completed]);
  });

  it.each([
    ['no amount', { amountMinor: undefined }],
    ['a zero amount', { amountMinor: 0 }],
    ['a negative amount', { amountMinor: -149_900 }],
    ['a fractional amount', { amountMinor: 1_499.5 }],
    ['an amount as text', { amountMinor: '149900' }],
    ['no currency', { currency: undefined }],
    ['an unknown currency', { currency: 'EUR' }],
  ])('a completed Purchase with %s is no event at all', async (_, change) => {
    expect(await parse({ ...completed, ...change })).toEqual([]);
  });
});
