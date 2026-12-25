/**
 * The way back to the Paid Lab someone wanted when they were sent to Pricing. A slug from the address
 * or from storage only ever picks a Lab from the page's own list; links are built from that Lab.
 */
const KEY = 'hwdojo.lab-after-purchase';

/** The Lab with this slug, if the page knows it. */
export const knownLab = <T extends { slug: string }>(labs: T[], slug: string | null): T | null => labs.find((l) => l.slug === slug) ?? null;

/** Pricing's own address, with the Lab when there is one, to come back to after sign-in. */
export const pricingUrl = (lab: { slug: string } | null) => (lab ? `/pricing?lab=${encodeURIComponent(lab.slug)}` : '/pricing');

/** A checkout is starting: remember its Lab in this tab, or forget an older one if it has none. */
export function rememberLab(lab: { slug: string } | null) {
  try {
    if (lab) sessionStorage.setItem(KEY, lab.slug);
    else sessionStorage.removeItem(KEY);
  } catch {
    // storage unavailable: the purchase goes on without the way back
  }
}

/** The remembered Lab, forgotten as it is read. Call only once the Pass is active. */
export function takeLab<T extends { slug: string }>(labs: T[]): T | null {
  try {
    const slug = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return knownLab(labs, slug);
  } catch {
    return null;
  }
}
