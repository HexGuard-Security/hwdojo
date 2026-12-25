import { describe, expect, it } from 'vitest';
import { codeError, signInError } from './sign-in-error.ts';

describe('signInError', () => {
  it('reads a disabled Account from what the server adds after a Google or GitHub sign-in', () => {
    expect(signInError('?next=%2F&error=BANNED_USER&error_description=This+Account+is+disabled')).toBe('signIn.error.disabled');
  });
  it('treats any other error as a failed sign-in with that provider', () => {
    expect(signInError('?next=%2F&error=access_denied')).toBe('signIn.error.oauth');
    expect(signInError('?error=banned')).toBe('signIn.error.oauth');
  });
  it('says nothing when there was no error', () => {
    expect(signInError('?next=%2Fpaths')).toBeNull();
    expect(signInError('')).toBeNull();
  });
});

describe('codeError', () => {
  it('says when the Account is disabled', () => {
    expect(codeError({ code: 'BANNED_USER', status: 403 })).toBe('signIn.error.disabled');
  });
  it('blames the code only when the server refused it', () => {
    expect(codeError({ code: 'INVALID_OTP', status: 400 })).toBe('signIn.error.code');
    expect(codeError({ code: 'TOO_MANY_ATTEMPTS', status: 403 })).toBe('signIn.error.code');
  });
  it('asks people to wait after too many requests', () => {
    expect(codeError({ status: 429 })).toBe('signIn.error.tooMany');
  });
  it('does not blame the code for a server failure or a dropped connection', () => {
    expect(codeError({ status: 500 })).toBe('signIn.error.generic');
    expect(codeError({ status: 503 })).toBe('signIn.error.generic');
    expect(codeError({})).toBe('signIn.error.generic');
    expect(codeError({ status: 0 })).toBe('signIn.error.generic');
  });
});
