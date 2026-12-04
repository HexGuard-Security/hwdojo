/** The site's Content Security Policy, shared by every response (app.ts) and the admin's Exact preview. */
export const TURNSTILE = 'https://challenges.cloudflare.com';

export const baseContentSecurityPolicy = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'", TURNSTILE],
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", 'data:'],
  fontSrc: ["'self'"],
  connectSrc: ["'self'"],
  // 'self' for the admin's Exact preview (ticket 146); every other page refuses framing (frame-ancestors 'none').
  frameSrc: ["'self'", TURNSTILE],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
};
export type ContentSecurityPolicy = typeof baseContentSecurityPolicy;

/** The policy with error reporting allowed to connect, when it's set up. */
export const sitePolicy = (errorReportingOrigin?: string): ContentSecurityPolicy =>
  errorReportingOrigin ? { ...baseContentSecurityPolicy, connectSrc: [...baseContentSecurityPolicy.connectSrc, errorReportingOrigin] } : baseContentSecurityPolicy;

/** As a header value: `defaultSrc` → `default-src 'self'`. */
export const policyHeader = (policy: ContentSecurityPolicy) =>
  Object.entries(policy)
    .map(([k, v]) => `${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)} ${v.join(' ')}`)
    .join('; ');
