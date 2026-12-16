<!--
  DRAFT for lawyer review (#21, #172). Not yet in effect, and deliberately outside content/legal/
  so no build shows it as the current Privacy Policy.

  To schedule it, once the review is done:
  1. Pick an effective date at least 30 days after the release that publishes it.
  2. Copy this file, without this comment, to content/legal/privacy/<YYYY-MM-DD>.md and release it.
  3. Send the 30-day notice (runbook, "A material change"):
     node apps/server/src/legal/send-notice.ts --page privacy --effective <date> --summary "Adds product news by email (only with your consent), the 90-day email record and support replies." --send
  4. Set MARKETING_PRIVACY_VERSION (Campaigns, #171) to that date: Send is disabled until it's in effect.

  What changes from 2026-12-01: marketing email (purpose, consent as the basis, withdrawing, Resend as
  sender, consent records, no per-person tracking), the 90-day email record, support replies, and the
  retention table rows for them.
-->
---
title: Privacy Policy
description: What hwdojo collects, why, who processes it, how long it is kept, and your rights.
---

This policy explains how **{{seller.legalName}}, trading as hwdojo** ("we") handles personal data. Everyone gets the same rights, wherever they live. Questions and requests: **privacy@hwdojo.com**.

## What we collect

- **Account:** your email address, display name, sign-in methods (email codes, Google or GitHub), roles, when you joined, which version of the Terms you accepted, your Pass-reminders setting, and whether you want product news (see Marketing email).
- **Learning data:** Progress on Lessons and Labs, Checkpoint answers, Lab Steps you met, when you opened a Lab's Bench, and your Flag submissions (when, which Lab, and whether they were correct; never the text you typed).
- **Passes and payments:** what you bought, when, the amount and currency, and refunds. Card and bank details go straight to Razorpay or Paddle; we never see or store them.
- **Messages:** what you send through the contact form, with your email address, and our replies to you.
- **HW101 (hw101.me):** we also run HW101, the hardware hacking community at hw101.me. Signing in there uses the same Account. If you join HW101 we keep your handle, display name, bio and links (all public on your profile), which version of the HW101 Code of Conduct you accepted and when, and when you confirmed you are 18 or over. What you post on its forum (threads, replies, and when you posted, edited or deleted them) is public under your handle. We also keep reports you make about posts, any suspension from the forum, and a record of every moderator action, with who took it, when and why. Images you add to HW101 forum posts are public while the post is: we store a new copy without the details a camera records, such as where a photo was taken, and don't keep the file you sent. Moderators can give you village badges (attended, crew or winner), which are public too. We keep which HW101 emails you want, and when we last emailed you about a thread or sent you the digest. Invitations to bring HW101 to an event are kept like contact messages.
- **Email record:** for each email we send you: which kind it was, its subject (with any sign-in code removed), when, and whether it was delivered, bounced or reported as spam. Never its content.
- **Consent records:** each time you say yes or no to product news: what you chose, when, how (the question after sign-in, your Account settings, or an Unsubscribe link), and which wording you saw.
- **Server logs:** IP address, time and page requested, used for security and rate limiting.

We count page views on the server as daily totals per page, referring site, campaign tag, country and device type. This uses **no script, no cookies, and stores no IP address or identifier**, so the totals can't be linked to you.

## Why we use it

- To run your Account, the Bench and your Progress (to perform our contract with you).
- To run HW101 and its forum for those who join it, and to keep the forum safe through reports, moderation and limits on new members (contract; legitimate interests).
- To email HW101 members about replies in threads they posted in (legitimate interests), and to send the weekly HW101 digest only to members who turn it on (consent). Both are changed in your settings on hw101.me, or turned off from a link in the email, without signing in.
- To take payments and keep tax and accounting records (legal obligation).
- To keep hwdojo secure, prevent abuse and enforce the Terms (legitimate interests).
- To send email you need: sign-in codes, receipts, Pass notices, legal notices and replies to your messages. Pass reminders are optional; you can turn them off on your Account page.
- To send product news and new Labs, only if you said yes (consent). See Marketing email.
- To keep a record of the email we send and whether it arrived, so we can fix delivery problems (legitimate interests).

**EU and UK legal bases:** contract (Account, Bench, Passes); legal obligation (payment records); legitimate interests (security, abuse prevention, aggregate counts, the email record, support replies); consent (marketing email and the weekly HW101 digest only).

## Marketing email

We send occasional **product news and new Labs** only if you say yes. We ask once, after your first sign-in, and nothing is ticked for you; you can change your mind any time in your Account settings.

- **Withdrawing consent:** every one of these emails has an **Unsubscribe** link that works at once, without signing in, and your mail app's own unsubscribe button works too. Unsubscribing stops product news only: sign-in codes, receipts and Pass reminders keep coming.
- **Sender:** these emails are sent through **Resend**, from a separate sending address used only for them.
- **Records:** we keep a record of each yes and no (see Consent records) to show what you agreed to.
- **No tracking of individuals:** these emails contain no tracking pixels and their links aren't tracked per person. Links carry a campaign tag (for example `utm_campaign`), so we see only how many visits a campaign brought, never who.

## Cookies and local storage

We use only strictly necessary cookies, so there is no consent banner:

| Name | Set by | Purpose | Lasts |
| --- | --- | --- | --- |
| `__Secure-hwdojo.session_token` | hwdojo | Keeps you signed in | About 30 days |
| `__Secure-hw101.session_token` | hw101.me | Keeps you signed in on hw101.me, if you sign in there | About 30 days |
| `__cf_bm`, `cf_clearance` | Cloudflare | Bot protection and the sign-in check (Turnstile) | Up to 30 minutes / up to a year |

Your browser also remembers your chosen currency (`hwdojo.currency`) in local storage. It never leaves your device.

## Who processes data for us

Your data is hosted on our own server in **India**. These processors help us run hwdojo:

| Processor | What for | Region |
| --- | --- | --- |
| Cloudflare | Network, security, DNS, email forwarding | Global |
| Cloudflare R2 | Encrypted backups | [Confirm when the bucket is created] |
| Resend | Sending email (transactional email, and product news from a separate account) | United States |
| Razorpay | INR payments | India |
| Paddle | USD payments (merchant of record) | [Confirm from Paddle's data processing terms] |
| Sentry | Error reports, with email and IP removed and no request bodies | [Confirm when the project is created] |
| Healthchecks.io | Monitoring that scheduled jobs ran (no personal data) | EU |
| Google, GitHub | Sign-in, if you choose them | United States |

Transfers outside India, the EU or the UK rely on the processor's standard contractual protections.

## How long we keep it

| Data | Kept |
| --- | --- |
| Account and learning data | Until you delete your Account |
| Flag submissions and Sharing events | Deleted with your Account |
| Payment records and receipts | 8 years, with your name and email removed when you delete your Account |
| Support conversations (your messages and our replies) | 12 months from the last message or reply |
| Invitations sent through hw101.me | 12 months |
| HW101 profile (handle, display name, bio, links, badges, email settings, Code of Conduct acceptance) | Until you leave HW101 or delete your Account |
| Forum posts | Until you delete them. When you leave HW101 or delete your Account, their text and your name are removed; the titles of threads you started stay, so others' replies still make sense |
| Images in HW101 forum posts | Until you take them out, delete the post, leave HW101 or delete your Account. An image you upload but never post is deleted after a day |
| Forum reports and moderator records | For the life of the forum; your name is removed from them when you delete your Account |
| Email record | 90 days |
| Consent records (product news) | Until you delete your Account |
| Server logs with IP addresses | 30 days |
| Error reports | 30 days |
| Admin audit log | For the life of the platform; entries about you are anonymised when you delete your Account |
| Daily page-view totals | Indefinitely (they contain no personal data) |
| Backups | Deleted data can remain in encrypted backups until they expire, at most 30 days |

## Your rights

You can see, download, correct and delete your data yourself: the [Account page](/account) has your settings, a full data export (your HW101 profile, forum posts and a list of your images included), and immediate deletion. On hw101.me you can edit your profile, delete your posts, or leave HW101 and keep your Account. For anything else (for example objecting to processing, restricting it, or asking what we hold) email **privacy@hwdojo.com**; we answer within 30 days. If you are in the EU or UK you may complain to your data protection authority.

**India (DPDP Act):** our Grievance Officer is {{seller.grievanceOfficer}}, reachable at **privacy@hwdojo.com**. You may also nominate someone to exercise your rights.

## Age

Accounts are for people aged 18 or older, on hwdojo.com and on hw101.me. If we learn an Account belongs to a minor, we delete it.

## Changes

For a material change we email every Account 30 days before it takes effect. Earlier versions stay readable on this site.
