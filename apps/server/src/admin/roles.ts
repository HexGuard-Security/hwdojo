/** The roles an Account can have (stored comma-separated in users.role). Everyone is a Learner. */
export const ROLES = ['admin', 'reviewer'] as const;
export type Role = (typeof ROLES)[number];

export function parseRoles(stored: string | null | undefined): Role[] {
  return (stored ?? '')
    .split(',')
    .map((r) => r.trim())
    .filter((r): r is Role => (ROLES as readonly string[]).includes(r));
}

export const storeRoles = (roles: Role[]) => [...new Set(roles)].sort().join(',') || null;
