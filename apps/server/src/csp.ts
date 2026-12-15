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

/**
 * The response headers every site on this server sends (hwdojo.com and hw101.me): the policy above,
 * strict-origin-when-cross-origin (the browser default: other sites get only our origin, never full
 * URLs; with no-referrer, same-origin form posts would arrive with "Origin: null" and fail the Origin
 * check), and no device features for any page (or anything injected into one). Payment stays
 * allowed for a provider's checkout.
 */
export const secureHeaderOptions = (errorReportingOrigin?: string) => ({
  contentSecurityPolicy: sitePolicy(errorReportingOrigin),
  referrerPolicy: 'strict-origin-when-cross-origin',
  permissionsPolicy: { camera: [], microphone: [], geolocation: [], usb: [], serial: [], bluetooth: [], hid: [], midi: [], browsingTopics: [] },
});
