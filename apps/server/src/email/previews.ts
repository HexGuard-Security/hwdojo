import { CODE_MINUTES } from '../auth/auth.ts';
import { contactForwardEmail, purchaseConfirmationEmail, type RenderedEmail, signInCodeEmail } from './templates.ts';

/**
 * Every email template with sample data: previewed at /dev/emails in the dev
 * server and snapshot-tested. A new template must be added here.
 */
export const EMAIL_PREVIEWS: Record<string, () => Promise<RenderedEmail>> = {
  'sign-in-code': () => signInCodeEmail('482913', CODE_MINUTES),
  'purchase-confirmation-inr': () => purchaseConfirmationEmail({ months: 6, currency: 'INR', amountMinor: 249900, endsOn: '1 June 2027' }),
  'purchase-confirmation-usd': () => purchaseConfirmationEmail({ months: 12, currency: 'USD', amountMinor: 4900, endsOn: '1 December 2027' }),
  contact: () =>
    contactForwardEmail({
      from: 'learner@example.com',
      topic: 'Labs and Lessons',
      message: 'The uart-console Lab says my baud rate is wrong,\nbut the logic analyzer shows 115200. What am I missing?',
      account: 'learner@example.com (acc_123)',
      id: 42,
    }),
};
