---
title: Keeping evidence
summary: Notes, photos, dumps and captures that let someone else check and reproduce what you found, and how to keep them safe.
minutes: 13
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

## What to keep, and how

| Material | Keep | Notes |
| --- | --- | --- |
| Photos | Both sides of each board, each chip marking, each wiring set-up | Original files with metadata; annotated copies separately |
| Dumps | Every flash, EEPROM and memory read, plus a second read for comparison | Never edit; work on copies; record SHA-256 |
| Captures | Logic analyzer files, packet captures, serial logs | With the time, set-up and what you did during the capture |
| Commands | The exact commands you ran and their output | A terminal log (`script`, or your terminal's logging) is the easiest record |
| Notes | What you tried, why, what happened, including failures | Timestamped |
| Physical items | Units, removed chips, cables | Labelled bags; chain-of-custody record if the client needs one |

## A lab notebook entry

```
2026-12-07 14:10  Unit 1 (serial L2-00417), SPI flash U3 (W25Q64JV, 3.3 V)
  Setup: CH341A + SOIC clip; SoC held in reset via R31 to GND (photo IMG_2231)
  Read 1: dump_u3_a.bin  sha256 5e1c…a0f2
  Read 2: dump_u3_b.bin  sha256 5e1c…a0f2  ← match
  Next: unpack config partition at 0x7F0000 (from boot log)
14:42  Found 16-byte value at 0x7F0040 used as AES key (see notes/aes-key.md)
  Compared with unit 2 dump: identical  → T2 FAILS: shared key across units
```

Short, timestamped, with filenames, hashes and photo references: someone else could repeat every step.

## Organising files

```
engagement-2026-12-lockco/
├── scope/                 signed authorisation, scope document
├── notes/                 lab notebook, per-finding notes
├── photos/original/       untouched camera files
├── photos/annotated/
├── dumps/                 read-only originals + SHA256SUMS
├── captures/
├── work/                  copies you modify, extracted filesystems
└── report/
```

Make `dumps/` read-only after each addition (`chmod -R a-w dumps`) and keep a `SHA256SUMS` file there, so you can always show the evidence is unchanged.

## Recap

- Evidence lets others reproduce your work and protects you.
- Keep a timestamped notebook: actions, observations, interpretations, dead ends.
- Keep photos, original dumps with hashes, captures and versions; work on copies.
- Protect evidence that contains secrets, redact them in reports, and never use them out of scope.
- Keep photos, dumps (twice, hashed), captures, command logs, notes and physical items; never edit originals.
- Notebook entries are timestamped, with filenames, hashes and photo references; organise files so evidence stays read-only.
