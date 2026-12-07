---
title: Scoping and threat modelling
summary: Agree what you're testing and why, then work out who would attack the device, what they want, and which attacks are worth testing.
minutes: 15
status: draft
---
## Scope first

Before touching a device, agree in writing:

- **What's in scope:** which product, which hardware revision and firmware version, which interfaces (hardware, radio, network, mobile app, cloud).
- **What's out of scope:** for example the vendor's production cloud, other customers' devices, or destructive tests on the only prototype.
- **Permission:** who authorised the work, and that they're entitled to. For your own purchased device, check the law where you are; for a client, a signed agreement.
- **Constraints:** number of units, whether you may destroy any, time available, and how to report anything urgent.

A clear scope protects you legally and stops the assessment drifting into whatever is most fun.

## Threat modelling: who, what and how

Threat modelling is a structured way to decide which attacks matter. For a device, ask:

1. **What's worth protecting?** Keys and credentials, user data, the firmware itself (the vendor's IP), the device's function (a lock should stay locked), and other devices or services it can reach.
2. **Who might attack, and with what?** A curious owner with a screwdriver; a thief with minutes; a competitor with a lab and many units; a remote attacker on the internet.
3. **Where can they reach it?** Draw the device's interfaces: [UART](term:uart), [SWD](term:swd), [SPI flash](term:spi-flash), USB, radio, network services, the update path, the app and the cloud. Each is an entry point.
4. **What could go wrong at each?** For each entry point and each asset, list the realistic attacks: read the flash and extract the cloud key; replay a radio command; install modified firmware.

## Ranking

You won't have time to test everything. Rank each threat by:

- **Impact:** what happens if it works, and to how many devices or users. An attack on one unit that reveals a key shared by all units is critical.
- **Effort:** time, equipment and skill needed, and whether it needs physical access.

High-impact, low-effort threats go first. A per-device secret behind a glitching attack is less urgent than a shared key on an unprotected flash chip.

## A scope document

Agree the scope in writing before touching anything. A one-page template:

| Section | Example |
| --- | --- |
| Client and contacts | Vendor X; product security lead; emergency contact |
| Target | Smart lock model L2, hardware rev C, firmware 3.1.0; companion app 5.2 (Android) |
| In scope | Two lock units (may be opened and damaged), the app, the lock's BLE interface, the local hub |
| Out of scope | The vendor's cloud production servers; other customers' devices; denial-of-service against shared services |
| Allowed actions | Chip-off and rework on supplied units; firmware modification; fault injection on unit 2 only |
| Test environment | Vendor-provided staging account and cloud environment for API testing |
| Data handling | Keys and personal data found are reported, not retained after the engagement |
| Timeline and reporting | Three weeks; interim call week 2; report in week 4 |
| Legal | Signed authorisation letter referencing this scope |

The authorisation letter matters: it's what distinguishes an assessment from unauthorised access. Keep it with your notes.

## Threat modelling with STRIDE

**STRIDE** is a checklist for "what could go wrong" at each part of the system map:

| Letter | Threat | Hardware example |
| --- | --- | --- |
| S | Spoofing identity | A cloned lock pairs with the app; a fake update server |
| T | Tampering | Modified firmware; a changed EEPROM flag |
| R | Repudiation | No log of who unlocked the door |
| I | Information disclosure | Keys readable from flash; Wi-Fi password in plain text |
| D | Denial of service | A command that bricks the lock; draining its battery |
| E | Elevation of privilege | A guest account becoming an admin; an open debug port giving full control |

Walk each component and each link from the system map through the six letters, and write down the threats that are plausible for this product and its attackers.

## A worked example: a smart lock

| Asset | Attacker | Path | Impact | Likelihood | Priority |
| --- | --- | --- | --- | --- | --- |
| Door opening | Passer-by with a phone | BLE command without authentication | High | Medium | Test first |
| Door opening | Someone who bought a unit | A key shared by every lock, extracted from flash | High | Medium | Test first |
| Owner's PIN codes | Burglar with minutes at the door | Debug port on the outside housing | High | Low | Test |
| Usage history | Vendor's cloud attacker | API without ownership checks | Medium | Low (out of scope here) | Note for the vendor |
| Battery life | Nearby attacker | Repeated wake-ups over BLE | Low | Medium | Test if time allows |

The table becomes the test plan's order in the next Lesson.

## Recap

- Agree scope, permission and constraints in writing before you start.
- Threat modelling asks what's worth protecting, who attacks with what, where they can reach it, and what could go wrong.
- Rank threats by impact and effort, and test the high-impact, low-effort ones first.
- Agree scope in a written document with an authorisation letter; walk the system through STRIDE; rank threats by impact and likelihood.
