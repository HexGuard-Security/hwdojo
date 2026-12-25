import { CODE_MINUTES } from '../auth/auth.ts';
import { legalChangeEmail, passEndingSoonEmail, passEndsTodayEmail, accountDeletedEmail, contactForwardEmail, emailChangeCodeEmail, emailChangedEmail, passGrantedEmail, passRevokedEmail,
  twoStepResetEmail, purchaseConfirmationEmail, type RenderedEmail, reviewAskedEmail, signInCodeEmail, supportReplyEmail, campaignEmail } from './templates.ts';

/**
 * Every email template with sample data: previewed at /dev/emails in the dev
 * server and snapshot-tested. A new template must be added here.
 */
export const EMAIL_PREVIEWS: Record<string, () => Promise<RenderedEmail>> = {
  'sign-in-code': () => signInCodeEmail('482913', CODE_MINUTES),
  campaign: () =>
    campaignEmail({
      subject: 'New Lab: dump firmware over SWD',
      preview: 'Attach to a real STM32 in the browser and read its flash.',
      body: 'The **SWD Lab** is live: attach to a real STM32 in your browser, halt the core and read its flash.\n\n## What you’ll do\n\n- Find the debug pads\n- Halt the core\n- Dump the flash\n\n**[Open the Lab](https://hwdojo.com/labs/swd-dump)**\n\nIt takes about 40 minutes and is part of the [Embedded Basics](https://hwdojo.com/paths/embedded-basics) Path.',
      tag: 'campaign-1',
      unsubscribeUrl: 'https://hwdojo.com/unsubscribe?u=sample&s=sample',
      address: 'Hexguard Security (OPC) Private Limited, Bengaluru, Karnataka, India',
    }),
  'purchase-confirmation-inr': () => purchaseConfirmationEmail({ months: 6, currency: 'INR', amountMinor: 249900, endsOn: '1 June 2027' }),
  'purchase-confirmation-usd': () => purchaseConfirmationEmail({ months: 12, currency: 'USD', amountMinor: 4900, endsOn: '1 December 2027' }),
  'purchase-confirmation-paddle': () => purchaseConfirmationEmail({ months: 3, currency: 'USD', amountMinor: 1900, endsOn: '1 March 2027', soldByPaddle: true }),
  'pass-granted': () => passGrantedEmail({ months: 1, days: 14, endsOn: '15 January 2027' }),
  'pass-revoked': () => passRevokedEmail({ months: 0, days: 30, endsOn: '1 March 2027' }),
  'two-step-reset': () => twoStepResetEmail(),
  'pass-revoked-none-left': () => passRevokedEmail({ months: 1, days: 0, endsOn: null }),
  'email-change-code': () => emailChangeCodeEmail({ code: '305118', minutes: 10, email: 'new-address@example.com' }),
  'email-changed': () => emailChangedEmail({ newEmail: 'new-address@example.com' }),
  'account-deleted': () => accountDeletedEmail(),
  'pass-ending-soon': () => passEndingSoonEmail({ endsOn: '8 Dec 2026', daysLeft: 7, accountUrl: 'https://hwdojo.com/account', pricingUrl: 'https://hwdojo.com/pricing' }),
  'pass-ending-tomorrow': () => passEndingSoonEmail({ endsOn: '2 Dec 2026', daysLeft: 1, accountUrl: 'https://hwdojo.com/account', pricingUrl: 'https://hwdojo.com/pricing' }),
  'pass-ends-today': () => passEndsTodayEmail({ endsOn: '1 Dec 2026', accountUrl: 'https://hwdojo.com/account', pricingUrl: 'https://hwdojo.com/pricing' }),
  'legal-change': () => legalChangeEmail({ policy: 'Terms of Service', effective: '15 Jan 2027', summary: 'Passes can now be bought in EUR, and the Refund Policy covers EUR payments.', url: 'https://hwdojo.com/legal/terms/2027-01-15' }),
  'review-asked': () => reviewAskedEmail({ title: 'Reading a UART banner', by: 'Asha', url: 'https://hwdojo.com/admin/content/edit?id=42', message: 'Is the baud-rate table right?' }),
  'support-reply': () => supportReplyEmail({ body: 'Thanks for writing. The baud rate the Lab expects is 115200: set it on the UART adapter before you open the console.', original: 'The uart-console Lab says my baud rate is wrong.\nWhat am I missing?', sentAt: '4 Dec 2026', topic: 'Labs and Lessons' }),
  contact: () =>
    contactForwardEmail({
      from: 'learner@example.com',
      topic: 'Labs and Lessons',
      message: 'The uart-console Lab says my baud rate is wrong,\nbut the logic analyzer shows 115200. What am I missing?',
      account: 'learner@example.com (acc_123)',
      id: 42,
    }),
};
