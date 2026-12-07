---
title: Writing the report
summary: Structure a hardware assessment report so executives understand the risk, engineers can reproduce and fix each finding, and severity is honest.
minutes: 14
status: draft
---
## Two audiences

A report is read by people who decide (they want to know how bad it is and what to do) and by engineers who fix (they need to reproduce each problem). A good report serves both, in that order.

## Structure

1. **Summary:** one page. What was tested, the overall picture, the most important findings in plain language, and what to do first.
2. **Scope and method:** product, hardware and firmware versions, what was and wasn't in scope, time spent, approach.
3. **Findings:** one section each, most severe first.
4. **Appendices:** tool versions, raw output, anything too long for a finding.

## Writing a finding

Each finding has:

- **A title that states the problem:** "Cloud API key shared by all units is readable from the SPI flash", not "SPI flash issue".
- **Severity**, with the reasoning (see below).
- **Description:** what's wrong and why it matters, in a few sentences.
- **Steps to reproduce:** exact, numbered, with the tools, connections and commands. An engineer who wasn't there should be able to follow them.
- **Evidence:** photos, output, hashes, redacted where secrets are involved.
- **Recommendation:** what to fix, and how. Practical, prioritised, and aware of constraints: "Provision a per-device key and store it in the secure element" beats "improve key management".

## Honest severity

Rate each finding by impact and by what it takes to exploit:

- Does it need physical access, and for how long? Special equipment? One unit or many?
- Does it affect one device, or every device of the product, or the vendor's whole service?
- Is there a realistic attacker who would bother?

Explain the rating in a sentence. Don't inflate (it erodes trust) or play down (it leaves users exposed). A widely used scoring system such as CVSS can help, but the reasoning matters more than the number.

## Also report what's good

Note the defences that worked: readout protection that held, a properly signed update. It shows the testing was thorough and tells the vendor what to keep.

## Try it on the Bench

[Assess a door keypad end to end](lab:assess-a-keypad) is a retest of a vendor's fix. Confirm the version, keep evidence, show what the fix stops and what it doesn't, and you'll have a finding to write up in the format above.

## Severity, consistently

Many reports use **CVSS** (the Common Vulnerability Scoring System) for a comparable number. Its base metrics fit hardware findings with some care:

| Metric | Hardware example |
| --- | --- |
| Attack vector | Physical (opening the device), Adjacent (BLE range, same LAN), Network |
| Attack complexity | Low (clip and read), High (precise fault injection) |
| Privileges and user interaction | None for most hardware attacks |
| Scope | Changed if one device's flaw affects others (a shared key) |
| Confidentiality, integrity, availability | What the attacker gains |

A shared key read from one bought unit's flash is "Physical" for that unit, but its real impact is on every other unit, often reachable over the network once you have the key. Explain that chain in the finding: the score alone can mislead.

## A finding, written out

**Title:** All L2 locks share one AES key, readable from any unit's flash

**Severity:** High. An attacker who buys one lock can open any other L2 lock within BLE range.

**Affected:** L2 hardware rev C, firmware 3.1.0 (and likely all earlier versions).

**Description:** The lock's BLE commands are encrypted with AES-128. The key is stored unencrypted at offset 0x7F0040 of the external SPI flash and is identical on both units tested.

**Steps to reproduce:**

1. Open unit 1; read U3 (W25Q64JV) with a SOIC clip and programmer while holding the SoC in reset.
2. Extract the 16 bytes at 0x7F0040.
3. Repeat on unit 2; the bytes are identical.
4. Using the key, encrypt the unlock command captured from the app and send it to unit 2 from a laptop: it unlocks.

**Evidence:** dump hashes, notebook entries 14:10–15:30, video of step 4.

**Recommendation:** Generate a unique key per lock at manufacture (or in a secure element), derive session keys per pairing, and enable flash encryption and debug lock. Plan a migration for units in the field.

Each part answers a reader's question: what, how bad, which units, how to reproduce, how we know, and what to do.

## Report structure

1. **Executive summary:** one page, no jargon, the three things that matter most.
2. **Scope and method:** what was tested, how, and what wasn't.
3. **Findings:** ordered by severity, each in the format above.
4. **Positive observations:** what was done well.
5. **Appendices:** tools and versions, evidence index, test plan with results.

## Recap

- Write for deciders first (a one-page summary), then for engineers (reproducible findings).
- Each finding: a problem-stating title, severity with reasoning, description, steps to reproduce, evidence, recommendation.
- Rate severity honestly from impact and exploitability, and explain it.
- Report what worked as well as what didn't.
- Use CVSS for comparability but explain the real chain of impact, especially for shared secrets.
- A finding has a specific title, severity, affected versions, description, reproduction steps, evidence and a recommendation.
