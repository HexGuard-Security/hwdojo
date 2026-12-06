---
title: Keeping evidence
summary: Notes, photos, dumps and captures that let someone else check and reproduce what you found, and how to keep them safe.
minutes: 7
status: draft
---
## A finding nobody can reproduce isn't a finding

Vendors, colleagues and sometimes lawyers will want to know exactly what you did and saw. Good evidence lets them repeat it, and protects you if what you did is questioned.

## Keep a lab notebook

Write as you go, with times:

- What you did: commands, settings, which pads you connected to what.
- What you saw: output, measurements, errors.
- What you think it means, kept separate from what you saw.
- Dead ends too: they show what was tested and save someone else the time.

A plain text file per device is enough. Write it for yourself in six months.

## Keep the raw material

- **Photos** of the board before and after changes, with the probe connections visible.
- **Every dump**, with its address, size and how it was read, plus a SHA-256 hash recorded at the time.
- **Captures:** serial logs, [logic analyzer](term:logic-analyzer) captures, network and radio captures.
- **Versions:** hardware revision, firmware version, tool versions.

Never edit originals. Work on copies, and name them so you can tell them apart (`flash-original.bin`, `flash-patched-pin.bin`).

## Keep it safe

Evidence often contains other people's secrets: Wi-Fi passwords, cloud credentials, personal data, the vendor's keys.

- Store it encrypted, and only as long as needed.
- Don't put real credentials in reports; show enough to prove the point (the first few characters, or a hash).
- Never use credentials you found on systems outside your scope, even "just to check".

## Recap

- Evidence lets others reproduce your work and protects you.
- Keep a timestamped notebook: actions, observations, interpretations, dead ends.
- Keep photos, original dumps with hashes, captures and versions; work on copies.
- Protect evidence that contains secrets, redact them in reports, and never use them out of scope.
