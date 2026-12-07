---
title: Coordinated disclosure
summary: How to report a vulnerability you found to a vendor, the usual timelines, what to do when they don't answer, and how to publish responsibly.
minutes: 13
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

## Where to find a security contact

| Where | What to look for |
| --- | --- |
| `https://vendor.example/.well-known/security.txt` | A standard file listing the security contact, PGP key and policy |
| The vendor's website | "Security", "Vulnerability disclosure", "PSIRT", "Responsible disclosure" pages |
| Bug bounty platforms | A programme listing for the vendor, with scope and safe-harbour terms |
| CVE Numbering Authorities | Many large vendors are CNAs and publish a contact |
| National CERTs | A coordinator who can reach the vendor when you can't |

## A timeline

A common default, based on widely used policies:

| Day | Step |
| --- | --- |
| 0 | Report sent, with the finding written as in the previous Lesson |
| ≤ 7 | Vendor acknowledges; if not, try other contacts or a CERT |
| ~30 | Vendor confirms and shares a fix plan |
| 90 | Target for a fix and public disclosure, adjusted by agreement (hardware fixes often need longer) |
| After the fix | Vendor advisory and CVE; your write-up |

Hardware changes the maths: a key baked into shipped devices can't be fixed by an update alone, so vendors may need longer, and may mitigate rather than fix. Agree what happens for devices that can't be updated.

## A first report, written out

```
Subject: Security issue in L2 smart lock: shared BLE key in flash

Hello,

I'm a security researcher and found an issue in the L2 smart lock (hardware rev C,
firmware 3.1.0) that lets someone who owns one lock open other L2 locks within
Bluetooth range. Details, reproduction steps and evidence are attached
(encrypted with the PGP key from your security.txt).

I'd like to coordinate disclosure. My default is to publish 90 days from today,
and I'm happy to adjust if you need more time for a fix or field mitigation.
Please confirm you've received this.

[Name], [contact]
```

Short, factual, no demands, a clear default timeline, and the details kept in an attachment protected with the vendor's key.

## Recap

- Coordinated disclosure gives the vendor time to fix while making sure users are protected and informed.
- Find the security contact or programme, and follow its rules.
- Report clearly with impact, reproduction steps and a proposed timeline; never ask for payment to stay quiet.
- Around 90 days is common, flexible for hardware; escalate through coordinators when vendors don't respond.
- Publish to help users, and request a CVE.
- Find contacts through security.txt, PSIRT pages, bug bounty platforms, CNAs or a national CERT.
- A 90-day default with acknowledgement within a week is common; hardware fixes may need longer and mitigation plans.
