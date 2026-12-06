---
title: How to write a hardware finding a vendor will fix
summary: The same vulnerability can be fixed in a week or ignored for a year depending on how it's written up. A worked example, before and after.
status: draft
cover: ./cover.svg
coverAlt: Two cards side by side; the left one has a vague title and a single line, the right one has a specific title, a severity label and numbered steps
related:
  - lesson:assessing-a-device/writing-the-report
  - lesson:assessing-a-device/coordinated-disclosure
  - term:coordinated-disclosure
  - term:threat-model
---
Engineers fix what they understand and can reproduce. Managers schedule what they believe matters. A good finding does both jobs in less than a page.

## Before

> **SPI flash issue.** The flash can be read and contains secrets. This is critical. Recommend securing the flash.

It's true and nearly useless. Which secrets? Read how? Critical for whom? Secure it how?

## After

> **Cloud API key shared by all units is readable from the external SPI flash**
>
> **Severity: high.** Needs brief physical access to one unit and a £10 clip, then gives write access to every customer's device settings through the cloud API.
>
> **Description.** The 8 MB SPI flash (U4, a 25-series part) is not encrypted. At offset 0x7F000 the configuration block holds the API key used by every unit to authenticate to the vendor's cloud. Comparing two units shows the key is identical.
>
> **Steps to reproduce.**
> 1. Remove the four case screws; U4 is next to the processor.
> 2. Hold the processor in reset by bridging TP3 to ground.
> 3. Clip onto U4 and read it with flashrom at 3.3 V.
> 4. Run `strings -n 32` on the dump; the key follows `api_key=`. Its first characters are `pk_live_9f…` (redacted).
>
> **Evidence.** Photos of the clip setup; SHA-256 of both dumps; the two redacted keys, matching.
>
> **Recommendation.** Give each unit its own credential, provisioned at manufacture and stored in the secure element already on the board (U7). Rotate the current shared key, and revoke it once all units are updated.

## What changed

- **The title states the problem** and its reach.
- **Severity has a reason**, naming access, equipment and impact, so readers can disagree with specifics, not feelings.
- **The steps are exact**: designators, test points, voltage, commands.
- **The secret is proved, not published.**
- **The recommendation is specific and possible**, using a part already on the board, and says what to do about units in the field.

Write every finding like the second one, and the [disclosure](term:coordinated-disclosure) conversation that follows gets much shorter.
