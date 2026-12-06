---
title: Coordinated disclosure
summary: How to report a vulnerability you found to a vendor, the usual timelines, what to do when they don't answer, and how to publish responsibly.
minutes: 8
status: draft
---
## Why coordinate

When you find a vulnerability in a product others own, its users are exposed until it's fixed. **Coordinated disclosure** gives the vendor a fair chance to fix it before details are public, while making sure it does get fixed and users eventually learn about it.

## Finding the right contact

- A **security contact** on the vendor's website, often at `/security` or in a `security.txt` file at `/.well-known/security.txt`.
- A **bug bounty** or vulnerability disclosure programme, with its own rules and scope.
- If there's no contact: a coordinator such as a national CERT can reach the vendor for you.

Read the programme's rules before you send anything; some forbid certain testing or require specific channels.

## The first report

Send a short, clear report:

- The product, versions and a one-line summary of the problem.
- The impact and who's affected.
- Steps to reproduce and evidence (redacted).
- Your proposed timeline and how to reach you.

Keep it factual and polite. Don't ask for money in exchange for not publishing: that's extortion, whatever the intent.

## Timelines

A common default is **90 days** from report to public disclosure, extended if the vendor is actively working on a fix and shorter if it's being exploited already. Hardware fixes can take longer than software: a key burned into fuses can't be changed by an update, and the vendor may need a new hardware revision. Be reasonable, and agree dates in writing.

## When things go wrong

- **No answer:** try other contacts, then a coordinator. Keep a record of every attempt.
- **A hostile answer or legal threats:** stop, keep your records, and get advice. Coordinators and digital rights organisations can help.
- **No fix by the deadline:** you can publish, ideally with mitigations users can apply themselves, and after telling the vendor when.

## Publishing

When you publish, help users and defenders more than attackers:

- Explain the problem, its impact and what users should do.
- Give the vendor's response and the timeline.
- Leave out working exploit details if a fix isn't widely deployed, or if they would mainly help attackers.
- Request a CVE identifier, so the issue can be tracked.

## Recap

- Coordinated disclosure gives the vendor time to fix while making sure users are protected and informed.
- Find the security contact or programme, and follow its rules.
- Report clearly with impact, reproduction steps and a proposed timeline; never ask for payment to stay quiet.
- Around 90 days is common, flexible for hardware; escalate through coordinators when vendors don't respond.
- Publish to help users, and request a CVE.
