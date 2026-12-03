import { describe, expect, it } from 'vitest';
import { lookupSession } from './session.ts';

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
