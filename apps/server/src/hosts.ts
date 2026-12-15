import { Hono } from 'hono';

/** The request's host as sites are named: lowercased, without a port. */
export const hostOf = (request: Request): string => (request.headers.get('host') ?? new URL(request.url).host).toLowerCase().replace(/:\d+$/, '');

/**
 * One process, two sites (ADR 0009): hw101.me and www.hw101.me go to the hw101 app; every other
 * host gets hwdojo exactly as before.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each site carries its own Variables
export function hostRouter(sites: { hw101Host: string; hw101: Hono<any, any, any>; hwdojo: Hono<any, any, any> }): Hono {
  const hw101Hosts = new Set([sites.hw101Host, `www.${sites.hw101Host}`]);
  const router = new Hono();
  router.all('*', (c) => (hw101Hosts.has(hostOf(c.req.raw)) ? sites.hw101.fetch(c.req.raw, c.env) : sites.hwdojo.fetch(c.req.raw, c.env)));
  return router;
}
