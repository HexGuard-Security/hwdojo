import type { Clock } from '@hwdojo/shared';
import type { Config } from '../config.ts';
import { fakeProvider } from './fake.ts';
import { paddleProvider } from './paddle.ts';
import type { PaymentProvider } from './provider.ts';
import { razorpayProvider } from './razorpay.ts';

/**
 * The payment providers this environment can use. Outside production that's the fake, plus Razorpay or Paddle
 * when a currency is routed to it and all its settings are there. If some are missing, one log line names them
 * and checkout keeps answering UNAVAILABLE.
 *
 * Razorpay is always in test mode and Paddle always the sandbox: no setting selects live. Production gets
 * neither, whatever is set, because neither has been checked against the real service (see razorpay.ts and paddle.ts).
 */
export function paymentProviders(config: Pick<Config, 'appEnv' | 'baseUrl' | 'payments'>, clock: Clock, doFetch: typeof fetch): PaymentProvider[] {
  const { INR, USD, fakeSecret, razorpay, paddle, missing } = config.payments;
  const providers = fakeSecret ? [fakeProvider(fakeSecret)] : [];
  if (config.appEnv === 'production') return providers;

  if (INR === 'razorpay' || USD === 'razorpay') {
    // The page the fake checkout returns to as well.
    const returnUrl = new URL('/account?purchase=complete', config.baseUrl).href;
    if (razorpay) providers.push(razorpayProvider({ ...razorpay, mode: 'test', returnUrl, fetch: doFetch }));
    else logMissing('razorpay', missing.razorpay);
  }
  if (INR === 'paddle' || USD === 'paddle') {
    if (paddle) providers.push(paddleProvider({ ...paddle, environment: 'sandbox', clock, fetch: doFetch }));
    else logMissing('paddle', missing.paddle);
  }
  return providers;
}

/** Names only: a value here would be a secret in the log. */
function logMissing(provider: string, missing: string[]): void {
  console.error(JSON.stringify({ msg: 'payment provider settings missing', provider, missing }));
}
