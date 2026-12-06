---
title: Scoping and threat modelling
summary: Agree what you're testing and why, then work out who would attack the device, what they want, and which attacks are worth testing.
minutes: 9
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

## Recap

- Agree scope, permission and constraints in writing before you start.
- Threat modelling asks what's worth protecting, who attacks with what, where they can reach it, and what could go wrong.
- Rank threats by impact and effort, and test the high-impact, low-effort ones first.
