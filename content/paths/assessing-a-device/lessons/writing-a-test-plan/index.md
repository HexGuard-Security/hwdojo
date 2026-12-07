---
title: Writing a test plan
summary: Turn the ranked threats into a plan of tests, ordered so that the least destructive come first and nothing important is forgotten.
minutes: 13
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

## A test plan template

| ID | Test | Threat it covers | Method | Tools | Pass criterion | Destructive? |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | BLE commands without pairing | Spoofing: passer-by opens door | Connect with a laptop, list GATT, replay app commands captured with the HCI snoop log | nRF Connect, Wireshark | Lock refuses commands from an unpaired client | No |
| T2 | Shared secrets in firmware | Information disclosure: one unit opens all | Read SPI flash on unit 1 twice; compare with unit 2 | Programmer, clip | No secret identical across units | No |
| T3 | Debug port access | Elevation: full control | Find SWD pads; connect; try memory reads | Debug probe, OpenOCD | Port disabled or locked | No |
| T4 | Firmware update authenticity | Tampering | Serve a modified update on a test network | Laptop AP, proxy | Lock refuses it | No |
| T5 | Settings EEPROM integrity | Tampering | Change a flag; check behaviour | I2C adapter | Change detected and rejected | Reversible |
| T6 | Fault injection on PIN check | Elevation | Out of scope for unit 1; unit 2 only, if time | — | — | Possibly |

Each row is traceable: from a threat in the threat model, to a method, to a result in the report.

## Timeboxing and checkpoints

Give each test a time budget (for example half a day), and decide in advance what happens at the end of it: report what you have, extend with the client's agreement, or move on. Schedule an interim check-in so serious findings reach the client early, especially anything affecting devices already in the field.

## A worked example: when a plan changes

During T2, the flash dump reveals the lock's firmware also contains the hub's firmware image, with a hardcoded cloud API token. That's outside the planned tests and touches the vendor's cloud, which is out of scope. The right move: record the evidence, stop there, and raise it with the client at once. They may extend the scope (with written agreement) or ask you to report it as-is. Testing the token against their servers without that agreement would be unauthorised access, however tempting.

## Recap

- A plan keeps assessments focused and reviewable.
- Each test names its threat, method, needs, risk and pass/fail.
- Order: passive and external, opening without changes, read before write, offline analysis, active tests, destructive tests last.
- Keep spares, back up memories, timebox tests and escalate severe findings early.
- Make each test a row: threat, method, tools, pass criterion, destructiveness; timebox and check in.
- When a test leads out of scope, stop, record, and ask the client before going further.
