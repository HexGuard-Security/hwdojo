/** Checks a Cloudflare Turnstile token. Injected so tests never call Cloudflare. */
export type TurnstileVerifier = (token: string | undefined, ip: string | undefined) => Promise<boolean>;

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function cloudflareTurnstile(secret: string): TurnstileVerifier {
  return async (token, ip) => {
    if (!token) return false;
    const body = new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}) });
    try {
      const res = await fetch(SITEVERIFY, { method: 'POST', body, signal: AbortSignal.timeout(5_000) });
      const result = (await res.json()) as { success?: boolean };
      return result.success === true;
    } catch {
      return false;
    }
  };
}

/** Test and development only: no widget, no check. */
export const skipTurnstile: TurnstileVerifier = async () => true;
