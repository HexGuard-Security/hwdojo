/**
 * Who may use which part of the admin (spec #139, ticket #141). The server enforces it on every
 * admin endpoint; the admin sidebar shows only the sections a viewer may use. Everyone is a
 * Learner; these roles are on top of that. A Moderator looks after the HW101 forum on hw101.me (plan 3a).
 */
export const ROLES = ['admin', 'editor', 'reviewer', 'moderator'] as const;
export type Role = (typeof ROLES)[number];

export function parseRoles(stored: string | null | undefined): Role[] {
  return (stored ?? '')
    .split(',')
    .map((r) => r.trim())
    .filter((r): r is Role => (ROLES as readonly string[]).includes(r));
}

export const storeRoles = (roles: Role[]) => [...new Set(roles)].sort().join(',') || null;

/** Any role that opens the admin at all. */
export const isStaff = (roles: readonly Role[]) => roles.length > 0;

export type SectionGroup = 'content' | 'people' | 'business';

export interface AdminSection {
  id: string;
  /** Message key for its name in the sidebar. */
  label: string;
  href: string;
  /** Sidebar group; the Overview has none and sits on top. */
  group: SectionGroup | null;
  roles: readonly Role[];
  /** Built yet? Sections still to come stay out of the sidebar so it never links to nothing. */
  ready: boolean;
}

/** The sidebar, in order (the admin organisation decision, #126). */
export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { id: 'overview', label: 'admin.section.overview', href: '/admin', group: null, roles: ['admin', 'editor', 'reviewer'], ready: true },
  { id: 'content', label: 'admin.section.content', href: '/admin/content', group: 'content', roles: ['admin', 'editor', 'reviewer'], ready: true },
  { id: 'search', label: 'admin.section.search', href: '/admin/search', group: 'content', roles: ['admin', 'editor'], ready: true },
  { id: 'releases', label: 'admin.section.releases', href: '/admin/releases', group: 'content', roles: ['admin', 'editor'], ready: true },
  { id: 'campaigns', label: 'admin.section.campaigns', href: '/admin/campaigns', group: 'people', roles: ['admin'], ready: true },
  { id: 'support', label: 'admin.section.support', href: '/admin/support', group: 'people', roles: ['admin'], ready: true },
  // The HW101 forum on hw101.me (plan 3a): reports, hiding, locking, suspensions.
  { id: 'community', label: 'admin.section.community', href: '/admin/community', group: 'people', roles: ['admin', 'moderator'], ready: true },
  { id: 'accounts', label: 'admin.section.accounts', href: '/admin/accounts', group: 'people', roles: ['admin'], ready: true },
  { id: 'payments', label: 'admin.section.payments', href: '/admin/payments', group: 'business', roles: ['admin'], ready: true },
  { id: 'settings', label: 'admin.section.settings', href: '/admin/settings', group: 'business', roles: ['admin'], ready: true },
  // Not in the sidebar: reached from the Overview's "This week" card.
  { id: 'metrics', label: 'admin.section.metrics', href: '/admin/metrics', group: null, roles: ['admin'], ready: true },
];

export type SectionId = (typeof ADMIN_SECTIONS)[number]['id'];

export const canUse = (roles: readonly Role[], section: string) =>
  ADMIN_SECTIONS.some((s) => s.id === section && s.roles.some((r) => roles.includes(r)));

/** The sections a viewer may use, in sidebar order. */
export const sectionsFor = (roles: readonly Role[]) => ADMIN_SECTIONS.filter((s) => s.roles.some((r) => roles.includes(r))).map((s) => s.id);

/** May write and publish content: Admins and Editors (Reviewers preview and comment only). */
export const canEditContent = (roles: readonly Role[]) => roles.includes('admin') || roles.includes('editor');
