import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, hotp, matchStep, otpauthUri, stepAt, totpAt } from './totp.ts';

// RFC 6238 Appendix B (SHA-1): the ASCII secret "12345678901234567890"; the RFC's 8-digit values,
// whose last six digits are what a 6-digit app shows.
const SECRET = base32Encode(Buffer.from('12345678901234567890'));
const VECTORS: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
];

describe('TOTP', () => {
  it('matches RFC 6238 (SHA-1, 30-second steps), 6 digits', () => {
    for (const [seconds, eight] of VECTORS) expect(totpAt(SECRET, seconds * 1000)).toBe(eight.slice(-6));
  });

  it('matches RFC 4226 HOTP values', () => {
    const key = base32Decode(SECRET);
    expect([0, 1, 2, 3, 9].map((c) => hotp(key, c))).toEqual(['755224', '287082', '359152', '969429', '520489']);
  });

  it('round-trips base32 and ignores spaces and case', () => {
    expect(base32Encode(base32Decode('JBSWY3DPEHPK3PXP'))).toBe('JBSWY3DPEHPK3PXP');
    expect(base32Decode('jbsw y3dp')).toEqual(base32Decode('JBSWY3DP'));
  });

  it('accepts a code one step either side, never one at or before the last used step, and rejects junk', () => {
    const now = 1_700_000_000_000;
    const step = stepAt(now);
    expect(matchStep(SECRET, totpAt(SECRET, now), now)).toBe(step);
    expect(matchStep(SECRET, totpAt(SECRET, now - 30_000), now)).toBe(step - 1);
    expect(matchStep(SECRET, totpAt(SECRET, now + 30_000), now)).toBe(step + 1);
    expect(matchStep(SECRET, totpAt(SECRET, now - 60_000), now)).toBeNull();
    expect(matchStep(SECRET, totpAt(SECRET, now), now, step)).toBeNull();
    expect(matchStep(SECRET, 'abcdef', now)).toBeNull();
    expect(matchStep(SECRET, '12345', now)).toBeNull();
  });

  it('builds the otpauth URI apps scan', () => {
    expect(otpauthUri('ABC', 'ada@example.com')).toBe('otpauth://totp/hwdojo%3Aada%40example.com?secret=ABC&issuer=hwdojo');
  });
});
