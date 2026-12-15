import { describe, expect, it } from 'vitest';
import { checkHandle, RESERVED_HANDLES } from './handle.ts';

describe('handles', () => {
  it('trims and lowercases a good handle', () => {
    expect(checkHandle(' Ada_L ')).toEqual({ ok: true, handle: 'ada_l' });
    expect(checkHandle('pin-out_42')).toEqual({ ok: true, handle: 'pin-out_42' });
  });

  it('needs 3 to 24 characters', () => {
    expect(checkHandle('ab')).toEqual({ ok: false, reason: 'LENGTH' });
    expect(checkHandle('a'.repeat(25))).toEqual({ ok: false, reason: 'LENGTH' });
    expect(checkHandle('a'.repeat(24))).toEqual({ ok: true, handle: 'a'.repeat(24) });
  });

  it('allows only a-z, 0-9, _ and -, so never an email', () => {
    for (const bad of ['ada@x.io', 'ada.l', 'adá', 'ada l', '<b>ada']) expect(checkHandle(bad)).toEqual({ ok: false, reason: 'CHARS' });
  });

  it('refuses reserved names in any case', () => {
    for (const r of ['Admin', 'HW101', 'crew', 'support', 'Moderator']) expect(checkHandle(r)).toEqual({ ok: false, reason: 'RESERVED' });
    expect(RESERVED_HANDLES.has('hwdojo')).toBe(true);
  });
});
