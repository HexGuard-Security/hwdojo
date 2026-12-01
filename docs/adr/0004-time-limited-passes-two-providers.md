# Paid access is a time-limited Pass, sold through Razorpay (INR) and Paddle (USD)

Learners pay once for a Pass of 3 or 12 months that unlocks the Bench of every Paid Lab; nothing renews by itself. Indian buyers pay in INR through Razorpay; everyone else pays in USD through Paddle, the merchant of record that handles foreign tax. We chose a Pass over a subscription because Indian recurring payments carry RBI e-mandate rules (₹15,000 auto-debit cap, 24-hour pre-debit notice, one-time mandate registration) and Razorpay cannot change a UPI subscription after it is set up, so a subscription would mean two different renewal mechanisms and a lot of mandate edge cases for little gain at launch.

## Considered options

- **Auto-renewing subscriptions.** Rejected for launch for the reasons above; can be added later as another way to extend a Pass.
- **One provider.** Stripe is invite-only in India with no UPI. Razorpay alone leaves foreign tax to us. Paddle alone costs 5% + $0.50 on every Indian sale and pays out in USD. YouPI-PG (self-hosted UPI via SMS parsing) is experimental and unlicensed.

## Consequences

- Access is checked only against the Account's Pass end date, never against a provider, a Purchase or a Flag (ADR 0003). A Pass from a Grant is indistinguishable.
- The pricing page routes by the visitor's country (from Cloudflare) with a manual switch; the currency paid decides the provider. Paddle can't block Indian buyers, and that's fine.
- Both providers sit behind one provider-neutral payment interface. If Razorpay rejects the business category, Paddle (which also takes UPI in INR) serves everyone.
- Refunds: 14 days on request on both providers, matching Paddle's minimum. A refund ends the Pass time that Purchase gave; Progress is kept.
- Paddle issues its own invoices. Razorpay buyers get an hwdojo receipt, which becomes a GST invoice once the company is registered.
