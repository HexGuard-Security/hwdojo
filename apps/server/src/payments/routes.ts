import type { Currency } from '@hwdojo/content';
import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { Passes } from '../passes/service.ts';
import { FAKE_SIGNATURE_HEADER, signFake } from './fake.ts';
import type { Payments } from './service.ts';

type Account = { id: string; email: string };
type Env = { Variables: { account: Account } };

const checkoutBody = z.object({ plan: z.string().max(20), currency: z.enum(['INR', 'USD']) });

/** /api/payments, /api/account/pass and /api/webhooks/:provider. */
export function paymentRoutes(opts: {
  payments: Payments;
  passes: Passes;
  origin: string;
  accountOf(request: Request): Promise<Account | null>;
  /** Outside production only: the fake provider's checkout page and its signing secret. */
  fake?: { secret: string };
}) {
  const app = new Hono<Env>();

  /** Default currency from the visitor's Cloudflare country (India → INR). */
  app.get('/payments/region', (c) => {
    c.header('Cache-Control', 'no-store');
    const currency: Currency = c.req.header('cf-ipcountry') === 'IN' ? 'INR' : 'USD';
    return c.json({ currency });
  });

  // Provider webhooks: authenticated by signature, not by session or Origin.
  app.post('/webhooks/:provider', async (c) => {
    const result = await opts.payments.handleWebhook(c.req.param('provider'), c.req.raw);
    if (result === 'unknown-provider') return c.json({ code: 'NOT_FOUND' }, 404);
    if (result === 'bad-signature') return c.json({ code: 'BAD_SIGNATURE' }, 400);
    // Not a 2xx, so the provider delivers it again later.
    if (result === 'retry') return c.json({ code: 'RETRY_LATER' }, 503);
    return c.json({ ok: true });
  });

  const signedIn = new Hono<Env>();
  // Scoped to these routes only: this sub-app is mounted at /api, so a '*' here would catch every /api route.
  const requireAccount: MiddlewareHandler<Env> = async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method === 'POST' && c.req.header('origin') !== opts.origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
    const account = await opts.accountOf(c.req.raw);
    if (!account) return c.json({ code: 'SIGN_IN_REQUIRED' }, 401);
    c.set('account', account);
    await next();
  };
  for (const path of ['/payments/checkout', '/payments/fake/*', '/account/*']) signedIn.use(path, requireAccount);

  signedIn.post('/payments/checkout', async (c) => {
    const parsed = checkoutBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
    const result = await opts.payments.checkout(c.get('account'), parsed.data.plan, parsed.data.currency);
    if ('error' in result) return c.json({ code: result.error }, result.error === 'UNAVAILABLE' ? 503 : 400);
    return c.json(result);
  });

  signedIn.get('/account/pass', async (c) => c.json(await opts.passes.history(c.get('account').id)));

  if (opts.fake) {
    const secret = opts.fake.secret;
    signedIn.get('/payments/fake/checkout/:purchase', (c) => {
      const id = c.req.param('purchase').replace(/[^a-z0-9_]/gi, '');
      return c.html(
        `<!doctype html><html lang="en"><meta charset="utf-8"><title>Test checkout</title>` +
          `<main style="font:16px system-ui;max-width:28rem;margin:4rem auto;padding:0 1rem">` +
          `<h1>Test checkout</h1><p>This is the fake payment provider used on staging and in tests. No money moves.</p>` +
          `<form method="post" action="/api/payments/fake/pay"><input type="hidden" name="purchase" value="${id}">` +
          `<button type="submit" style="min-height:2.75rem;padding:0 1rem">Pay (test)</button></form></main></html>`,
      );
    });
    // The form posts here; the server then delivers a signed webhook to itself, through the real webhook path.
    signedIn.post('/payments/fake/pay', async (c) => {
      const form = await c.req.parseBody();
      const purchaseId = String(form.purchase ?? '');
      const purchase = await opts.payments.purchaseToPay(purchaseId);
      if (!purchase || purchase.userId !== c.get('account').id) return c.json({ code: 'NOT_FOUND' }, 404);
      const { amountMinor, currency } = purchase;
      const body = JSON.stringify({ eventId: `fake_${crypto.randomUUID()}`, type: 'purchase-completed', purchaseId, providerRef: `fake_ref_${purchaseId}`, amountMinor, currency });
      const webhook = new Request('http://internal/api/webhooks/fake', {
        method: 'POST',
        headers: { [FAKE_SIGNATURE_HEADER]: signFake(secret, body), 'content-type': 'application/json' },
        body,
      });
      await opts.payments.handleWebhook('fake', webhook);
      return c.redirect('/account?purchase=complete', 303);
    });
  }

  app.route('/', signedIn);
  return app;
}
