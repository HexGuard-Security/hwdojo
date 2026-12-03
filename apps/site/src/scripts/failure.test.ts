import { describe, expect, it } from 'vitest';
import { HttpError, failureOf, signInAgainHref } from './failure.ts';

describe('failureOf', () => {
  it('a 401 means the session ended', () => {
    expect(failureOf(new Response(null, { status: 401 }), true)).toBe('session');
    expect(failureOf(new HttpError(401), true)).toBe('session');
  });

  it('any other answer from the server is a plain failure', () => {
    for (const status of [400, 403, 500, 502, 503]) {
      expect(failureOf(new Response(null, { status }), true)).toBe('other');
      expect(failureOf(new HttpError(status), false)).toBe('other');
    }
  });

  it('no answer at all means offline', () => {
    expect(failureOf(new TypeError('Failed to fetch'), true)).toBe('offline');
    expect(failureOf(new Error('anything'), false)).toBe('offline');
  });

  it('an unexpected error while online is a plain failure', () => {
    expect(failureOf(new Error('bad json'), true)).toBe('other');
  });
});

describe('signInAgainHref', () => {
  it('returns to the same page, query and anchor included', () => {
    expect(signInAgainHref({ pathname: '/labs/blink-serial/bench', search: '?step=2', hash: '#flag' })).toBe(
      '/sign-in?next=%2Flabs%2Fblink-serial%2Fbench%3Fstep%3D2%23flag',
    );
  });
});
