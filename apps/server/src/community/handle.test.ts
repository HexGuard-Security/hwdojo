import { describe, expect, it } from 'vitest';
import { checkHandle, isHandle, RESERVED_HANDLES } from './handle.ts';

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

  it('refuses look-alikes of reserved names: with separators or numbers added', () => {
    for (const r of ['hw-101', 'h_w_101', 'hw1011', 'hw101-2', 'admin1', 'ad-min', '_admin_', 'moderator-99', 'hex-guard']) expect(checkHandle(r), r).toEqual({ ok: false, reason: 'RESERVED' });
    for (const fine of ['hw102', 'hwfan', 'administer', 'badmin', 'me42', 'news_7', 'crewcut', 'ada1']) expect(checkHandle(fine), fine).toEqual({ ok: true, handle: fine });
  });

  it('can tell a well-formed handle from one that is free to take', () => {
    expect(isHandle('admin1')).toBe(true);
    for (const bad of ['Ada', 'ab', 'a.b', 'a'.repeat(25), ' ada', 'ada\n']) expect(isHandle(bad), bad).toBe(false);
  });
});
