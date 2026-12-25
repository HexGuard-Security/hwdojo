import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { knownLab, pricingUrl, rememberLab, takeLab } from './lab-return.ts';
import { safeNext } from './next.ts';

const paid = { slug: 'paid-lab', title: 'Paid Lab' };
const other = { slug: 'other-lab', title: 'Other Lab' };
const labs = [paid, other];
const BAD = [null, '', 'no-such-lab', 'Paid-Lab', 'paid-lab ', 'paid-lab/../x', '//evil.example', 'https://evil.example', 'javascript:alert(1)', '__proto__'];

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => stored.set(k, v),
    removeItem: (k: string) => stored.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('the address to come back to after sign-in', () => {
  it('keeps a known Lab, and passes the sign-in check unchanged', () => {
    expect(pricingUrl(knownLab(labs, 'paid-lab'))).toBe('/pricing?lab=paid-lab');
    expect(safeNext('/pricing?lab=paid-lab')).toBe('/pricing?lab=paid-lab');
  });

  it('is plain Pricing for anything else', () => {
    for (const bad of BAD) expect(pricingUrl(knownLab(labs, bad)), JSON.stringify(bad)).toBe('/pricing');
  });
});

describe('the Lab remembered through checkout', () => {
  it('comes back once', () => {
    rememberLab(paid);
    expect(takeLab(labs)).toBe(paid);
    expect(takeLab(labs)).toBeNull();
  });

  it('is replaced by a newer choice, and forgotten by a checkout without a Lab', () => {
    rememberLab(paid);
    rememberLab(other);
    expect(takeLab(labs)).toBe(other);
    rememberLab(paid);
    rememberLab(null);
    expect(stored.size).toBe(0);
  });

  it('is ignored and cleared when storage holds something the page does not know', () => {
    for (const bad of BAD.filter((b) => b !== null)) {
      rememberLab({ slug: bad });
      expect(takeLab(labs), JSON.stringify(bad)).toBeNull();
      expect(stored.size).toBe(0);
    }
  });

  it('does nothing, and throws nothing, when storage is blocked', () => {
    vi.stubGlobal('sessionStorage', undefined);
    expect(() => rememberLab(paid)).not.toThrow();
    expect(() => rememberLab(null)).not.toThrow();
    expect(takeLab(labs)).toBeNull();
  });
});
