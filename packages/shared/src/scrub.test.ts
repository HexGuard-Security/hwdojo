import { describe, expect, it } from 'vitest';
import { scrubEvent, scrubText } from './scrub.ts';

describe('scrubEvent', () => {
  it('removes the user, request body, cookies, query string and most headers', () => {
    const event = scrubEvent({
      user: { id: 'u1', email: 'a@example.com', ip_address: '203.0.113.9' },
      extra: { body: 'secret' },
      request: {
        url: 'https://hwdojo.com/api/auth/verify?email=a@example.com&code=123456',
        data: '{"email":"a@example.com"}',
        cookies: { session: 'abc' },
        query_string: 'email=a@example.com',
        env: { REMOTE_ADDR: '203.0.113.9' },
        headers: { 'User-Agent': 'Firefox', Cookie: 'session=abc', 'X-Forwarded-For': '203.0.113.9', 'CF-Connecting-IP': '203.0.113.9', Referer: 'https://hwdojo.com/sign-in?email=a@example.com' },
      },
    });
    expect(event).toEqual({
      request: { url: 'https://hwdojo.com/api/auth/verify', headers: { 'User-Agent': 'Firefox', Referer: 'https://hwdojo.com/sign-in' } },
    });
  });

  it('replaces email addresses in messages, exceptions and breadcrumbs', () => {
    const event = scrubEvent({
      message: 'no Account for learner.one+x@mail.example.co.in',
      exception: { values: [{ value: 'duplicate key: (email)=(b@example.com)' }] },
      breadcrumbs: [{ message: 'sent to c@example.org', data: { to: 'c@example.org' } }],
    });
    expect(event.message).toBe('no Account for [email]');
    expect(event.exception?.values?.[0]?.value).toBe('duplicate key: (email)=([email])');
    expect(event.breadcrumbs).toEqual([{ message: 'sent to [email]' }]);
  });

  it('leaves text without addresses alone', () => {
    expect(scrubText('Lab swd-dump failed at 0x20000000 @ step 3')).toBe('Lab swd-dump failed at 0x20000000 @ step 3');
  });
});
