import { describe, expect, it } from 'vitest';
import { signInError } from './sign-in-error.ts';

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
