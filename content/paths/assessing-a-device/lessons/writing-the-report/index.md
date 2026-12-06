---
title: Writing the report
summary: Structure a hardware assessment report so executives understand the risk, engineers can reproduce and fix each finding, and severity is honest.
minutes: 8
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

## Recap

- Write for deciders first (a one-page summary), then for engineers (reproducible findings).
- Each finding: a problem-stating title, severity with reasoning, description, steps to reproduce, evidence, recommendation.
- Rate severity honestly from impact and exploitability, and explain it.
- Report what worked as well as what didn't.
