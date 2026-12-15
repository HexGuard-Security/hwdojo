import { describe, expect, it } from 'vitest';
import { ADMIN_SECTIONS, canUse, isStaff, parseRoles, sectionsFor, storeRoles } from './admin-access.ts';

describe('admin access', () => {
  it('parses and stores roles, ignoring anything unknown', () => {
    expect(parseRoles('reviewer,editor,owner')).toEqual(['reviewer', 'editor']);
    expect(parseRoles(null)).toEqual([]);
    expect(storeRoles(['reviewer', 'admin', 'reviewer'])).toBe('admin,reviewer');
    expect(storeRoles([])).toBeNull();
  });

  it('gives each role its sections, in sidebar order', () => {
    expect(sectionsFor(['editor'])).toEqual(['overview', 'content', 'search', 'releases']);
    expect(sectionsFor(['reviewer'])).toEqual(['overview', 'content']);
    expect(sectionsFor(['admin'])).toEqual(ADMIN_SECTIONS.map((s) => s.id));
    expect(sectionsFor(['editor', 'reviewer'])).toEqual(['overview', 'content', 'search', 'releases']);
    expect(sectionsFor([])).toEqual([]);
  });

  it('keeps Accounts, Payments, Settings, Support, Campaigns and Metrics for Admins', () => {
    for (const section of ['accounts', 'payments', 'settings', 'support', 'campaigns', 'metrics']) {
      expect(canUse(['editor', 'reviewer'], section), section).toBe(false);
      expect(canUse(['admin'], section), section).toBe(true);
    }
    expect(canUse(['admin'], 'no-such-section')).toBe(false);
  });

  it('knows the Moderator role (hw101.me forum, plan 3a)', () => {
    expect(parseRoles('moderator,editor')).toEqual(['moderator', 'editor']);
    expect(storeRoles(['moderator', 'admin'])).toBe('admin,moderator');
    expect(isStaff(['moderator'])).toBe(true);
  });

  it('gives Moderators the Community section and nothing else; Admins have it too', () => {
    expect(sectionsFor(['moderator'])).toEqual(['community']);
    expect(canUse(['admin'], 'community')).toBe(true);
    expect(canUse(['editor', 'reviewer'], 'community')).toBe(false);
    for (const section of ['overview', 'content', 'accounts', 'support', 'payments']) expect(canUse(['moderator'], section), section).toBe(false);
  });

  it('opens the admin to any role, and not to Learners', () => {
    expect(isStaff([])).toBe(false);
    expect(isStaff(['reviewer'])).toBe(true);
  });
});
