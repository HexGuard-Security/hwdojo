---
title: Writing a test plan
summary: Turn the ranked threats into a plan of tests, ordered so that the least destructive come first and nothing important is forgotten.
minutes: 7
status: draft
---
## Why plan at all

Without a plan, assessments go where the interesting rabbit hole leads, and the boring but critical checks get skipped. A short written plan keeps you honest, lets someone else review your approach, and makes the report easier to write.

## What a test plan contains

For each test:

- **The threat it addresses**, from your threat model.
- **What you'll do**, in a sentence or two: "Read the SPI flash in circuit with a clip; search for credentials and keys."
- **What you need:** tools, units, access.
- **Whether it's destructive or risky.**
- **What counts as a pass or a finding.**

Keep it in a table or a checklist you update as you work.

## Order the tests

A good order for most devices:

1. **Passive and external first:** documentation, FCC filings, the app, network scans, radio listening, USB enumeration.
2. **Open the case without changing anything:** photos, part identification, interfaces found, voltages measured.
3. **Read before write:** console output, debug port read access, dumps of every memory.
4. **Analyse offline:** firmware analysis and reverse engineering of the dumps.
5. **Active tests:** sending commands, modifying firmware, patching, injecting traffic.
6. **Destructive and slow tests last:** chip-off, glitching, anything that might brick a unit.

The order means a broken unit costs you as little as possible, and every later test can use what the earlier ones found.

## Plan for the unexpected

- **Keep a spare unit** for destructive tests, if you can.
- **Back up every memory** before any write.
- **Set a timebox** for each test; if something isn't working, note it and move on.
- **Stop and report early** if you find something severe, such as a shared key that affects deployed devices, if your agreement says so.

## Recap

- A plan keeps assessments focused and reviewable.
- Each test names its threat, method, needs, risk and pass/fail.
- Order: passive and external, opening without changes, read before write, offline analysis, active tests, destructive tests last.
- Keep spares, back up memories, timebox tests and escalate severe findings early.
