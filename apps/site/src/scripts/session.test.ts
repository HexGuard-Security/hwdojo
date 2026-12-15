import { describe, expect, it } from 'vitest';
import { lookupSession, termsStep } from './session.ts';

const respond = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('lookupSession', () => {
  it('is signed in when the server returns a user', async () => {
    expect(await lookupSession(respond(200, { user: { id: 'u', name: 'Ada', email: 'a@example.com' } }))).toEqual({ kind: 'signed-in', user: { id: 'u', name: 'Ada', email: 'a@example.com' } });
  });
  it('is signed out only when the server says there is no session', async () => {
    expect(await lookupSession(respond(200, null))).toEqual({ kind: 'signed-out' });
  });
  it('is unknown on a server error or when offline, never signed out', async () => {
    expect(await lookupSession(respond(503, {}))).toEqual({ kind: 'unknown' });
    expect(await lookupSession(respond(500, {}))).toEqual({ kind: 'unknown' });
    const offline = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await lookupSession(offline)).toEqual({ kind: 'unknown' });
  });
});

// An Account made on hw101.me hasn't accepted HWDOJO's Terms (plan 2): the server treats it as
// signed out until it does, and the site sends it to the Terms step.
describe('an Account without HWDOJO\'s Terms', () => {
  it('is its own state, not signed in', async () => {
    expect(await lookupSession(respond(200, { user: { id: 'u', name: 'Ada', email: 'a@example.com', termsVersion: null } }))).toEqual({ kind: 'terms' });
    const accepted = { id: 'u', name: 'Ada', email: 'a@example.com', termsVersion: '2026-12-01' };
    expect(await lookupSession(respond(200, { user: accepted }))).toEqual({ kind: 'signed-in', user: accepted });
  });
  it('is sent to the Terms step and back to where it was, except from sign-in itself', () => {
    expect(termsStep({ kind: 'terms' }, '/paths/uart?x=1')).toBe('/sign-in?step=terms&next=%2Fpaths%2Fuart%3Fx%3D1');
    expect(termsStep({ kind: 'terms' }, '/sign-in?step=terms&next=%2F')).toBeNull();
    expect(termsStep({ kind: 'signed-out' }, '/paths')).toBeNull();
  });
  it('can read the Terms and Privacy Policy, and ask for help, before accepting', () => {
    for (const here of ['/legal/terms', '/legal/privacy', '/legal/terms/2026-12-01', '/contact', '/account-deleted']) expect(termsStep({ kind: 'terms' }, here), here).toBeNull();
    expect(termsStep({ kind: 'terms' }, '/legalese')).not.toBeNull();
  });
});
