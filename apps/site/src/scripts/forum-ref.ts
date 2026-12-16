/**
 * The thread a Moderator typed or pasted in the admin: a full hw101.me address, its path, or just the
 * number. Only the number after /forum/t/ counts, never one elsewhere in the address ("hw101").
 */
export function threadIdOf(ref: string): string | null {
  const text = ref.trim();
  return /\/forum\/t\/(\d{1,15})(?:[-/?#]|$)/.exec(text)?.[1] ?? /^\d{1,15}$/.exec(text)?.[0] ?? null;
}
