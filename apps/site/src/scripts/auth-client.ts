import { createAuthClient } from 'better-auth/client';
import { emailOTPClient } from 'better-auth/client/plugins';

/** Browser client for the server's /api/auth routes (same origin). Only the sign-in and Account pages load it. */
export const authClient = createAuthClient({ basePath: '/api/auth', plugins: [emailOTPClient()] });

/** Only same-site paths are followed after sign-in. */
export function safeNext(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}
