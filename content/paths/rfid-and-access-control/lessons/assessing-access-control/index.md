---
title: Assessing an access control system
summary: Scope and authorise an access control assessment, follow the credential from card to controller with a layered test plan, choose the right tools, rate and write up the common findings, and give the client a realistic migration roadmap.
minutes: 25
status: draft
---
## From knowing to assessing

The earlier Lessons explained the parts. This one puts them together into an assessment: a structured look at a system you've been engaged to test, ending in findings the owner can act on. It follows the method of [Assessing a device end to end](path:assessing-a-device), applied to a building's doors.

## Scope and authorisation

Access control assessments touch buildings, people and safety systems, so the paperwork matters even more than usual:

| Agree in writing | Why |
| --- | --- |
| **Who authorises it** | The building owner or the organisation that runs the access system, not just a tenant or an employee |
| **Which doors, readers and controllers** are in scope | Some doors protect other tenants, data centres or safety systems |
| **Which credentials you'll use** | Test cards issued to you for the engagement; never staff badges |
| **What you may do to hardware** | Removing a reader from the wall, opening a controller, connecting to reader cables |
| **When** | Out of hours for disruptive tests; with security staff informed |
| **Contacts** | Who to call if an alarm triggers or a door fails |
| **Safety limits** | No changes to fire-exit hardware or fail-safe locking; no tests that could trap anyone |
| **Data handling** | How captured card numbers and keys are stored and destroyed |

Carry the authorisation letter during on-site work. [Legal and ethical hardware hacking](lesson:getting-started/legal-and-ethics) covers the principles.

## Follow the credential

::figure[An access control system tested layer by layer, following the credential from card to people and process. Each layer has one key question.]{src="./layers.svg" alt="Five boxes in a row joined by arrows: Credential, Reader, Link, Controller, People and process. Under each, its question: Credential, what technology: ID-only, Classic, or AES with keys? Reader, what does it check: UID only, or real authentication? Link, Wiegand or OSDP: Secure Channel, unique keys? Controller, how is it run: network, defaults, firmware, logs. People and process, who gets a card: enrolment, revocation, visitors, monitoring. A note says the system is as strong as its weakest layer: strong cards behind a UID-only reader, or encrypted cards on plain Wiegand, give the protection of the weaker part."}

### The test plan

| Layer | Test | How | Finding if |
| --- | --- | --- | --- |
| Credential | Identify every technology on issued cards | Dual-band research tool; ATQA, SAK, GET_VERSION | LF chip present; Classic or Plus SL1 |
| Credential | Check for default or well-known keys | Default-key checks on your test card | Any sector or application opens with a known key |
| Credential | Check card number allocation | Compare several issued test cards | Sequential numbers, shared facility code only |
| Reader | Find what the reader verifies | Present a test copy of your own test card's UID on a UID-writable card or emulator | The copy is accepted |
| Reader | Find which technologies it accepts | Present LF and HF test credentials | Readers accept a weaker technology than issued |
| Reader | Check tamper detection | Remove a reader (authorised) and see whether an alarm reaches the monitoring system | No alarm |
| Reader | Look at the hardware | Interfaces, keys in flash, configuration method | Debug ports open; keys in flash; unauthenticated config cards or apps |
| Link | Identify Wiegand or OSDP | Inspect wiring and a logic analyzer or RS-485 capture (authorised) | Wiegand; OSDP without Secure Channel or with the default key |
| Controller | Network exposure | Scan its management interfaces | Default credentials, clear-text protocols, outdated firmware |
| Controller | Event handling | Trigger events (forced door, held open, failed reads) with staff | Events not logged or not reviewed |
| Process | Revocation | Ask for a test card to be revoked, then try it | Revoked cards still work at some doors (offline readers, sync delays) |
| Process | Enrolment and visitors | Review procedures | Shared visitor cards, no expiry, no audit |

Two tests on that list deserve a note. The **UID-copy test** uses only your own engagement card and a writable card or an emulator you control: it shows whether the reader authenticates the card or only reads its serial number. The **tamper test** is often the most revealing: many sites have tamper switches that aren't wired, or alarms nobody watches.

## Tools

| Tool | Good for | Limits |
| --- | --- | --- |
| **Proxmark3** (RDV4, Easy) | LF and HF: identification, sniffing reader-card exchanges, key checks, emulation; the research standard | Learning curve |
| **ChameleonUltra** and similar | Fast HF and LF reading and emulation in a small device | Fewer analysis features |
| **Flipper Zero** | Quick LF and basic HF identification, reading and emulation | Limited for secure HF cards and detailed analysis |
| **Phone with NXP TagInfo or similar** | Identifying HF cards and NDEF in seconds | HF only; no raw access |
| **PN532 or ACR122U with libnfc** | Scripting HF tests | HF only, ISO 14443 A focus |
| **Logic analyzer** | Decoding Wiegand on authorised reader wiring | Needs physical access to the cable |
| **RS-485 adapter with an OSDP decoder** | Capturing OSDP and checking Secure Channel | As above |
| **SDR** | Seeing LF and HF fields and activity | Visual, not decoding |

## Rating the common findings

Severity depends on what the doors protect and how easy the attack is in practice. Typical ratings:

| Finding | Typical severity | Why |
| --- | --- | --- |
| Readers accept 125 kHz ID-only credentials | High | Any card read briefly can be copied |
| MIFARE Classic in use (any keys) | High | Keys recoverable; contents can be copied or altered |
| Readers check only the UID or CSN | High | Card cryptography is bypassed entirely |
| Default keys on cards or OSDP Secure Channel | High | Protection exists only on paper |
| Controller management with default credentials, reachable from the user network | Critical | Full control of every door |
| Wiegand links with no tamper monitoring | Medium | Requires removing a reader, but goes unnoticed |
| Revoked cards still accepted at some doors | High | Departing staff keep access |
| Sequential card numbers | Low | Makes other weaknesses easier |
| No review of forced-door and tamper alarms | Medium | Attacks go undetected |

Write each finding the way [Writing the report](lesson:assessing-a-device/writing-the-report) describes: what you did, what happened, why it matters for this site, and what to do, with evidence (photos, captures with card numbers redacted, configuration screenshots).

## A realistic roadmap

Replacing every card and reader at once is rarely possible. Give the client an order:

| Phase | Actions | Effect |
| --- | --- | --- |
| **Now** | Change controller credentials, segregate its network, wire and monitor tamper switches, review alarms, fix revocation | Closes the cheapest, most serious gaps |
| **Next** | Reconfigure readers to authenticate credentials instead of reading the UID; disable LF on upgraded readers; enable OSDP Secure Channel with unique keys | Uses existing hardware better |
| **Then** | Issue AES-based credentials (DESFire EV2/EV3 or equivalent, or mobile credentials) with diversified keys and keys in reader SAMs | Removes copyable credentials |
| **Finally** | Remove remaining LF and Classic readers and cards; replace Wiegand runs with OSDP | Retires legacy technology |

## What good looks like

A well-run access control system has: AES-based credentials with per-card keys; readers that authenticate them, with keys in a SAM; OSDP with Secure Channel and unique keys; monitored tamper and door alarms; controllers on a managed, segregated network; and processes that issue, expire and revoke credentials promptly and audit them regularly.

## Going further

- **IEC 60839-11-1** (electronic access control systems: requirements) and the **SIA OSDP** specification.
- **The Proxmark3 community wiki** for tool usage on your own cards.
- **NIST SP 800-116** on using PIV credentials in physical access control, a good model for strong designs.
- [Physical access and the supply chain](path:physical-access-and-supply-chain) for door hardware and physical testing.

## Recap

- Get written authorisation from the system's owner, with doors, credentials, hardware handling, timing, contacts and safety limits agreed.
- Test layer by layer: credential, reader, link, controller, people and process; the weakest layer sets the system's strength.
- Use only engagement cards: identify technologies, check default keys, test whether readers check only the UID, check tamper alarms, links and controllers, and revocation.
- Rate findings by what the doors protect; LF ID-only, Classic, UID-only checks, default keys and exposed controllers are the usual serious ones.
- Give a phased roadmap: fix configuration and monitoring now, reconfigure readers next, then replace credentials, then retire legacy readers and links.
