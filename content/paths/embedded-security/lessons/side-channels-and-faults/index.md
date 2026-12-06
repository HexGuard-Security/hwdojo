---
title: Side channels and fault injection
summary: How timing, power and glitches reveal secrets or skip checks without any software bug, and what designers do about it.
minutes: 10
status: draft
---
## Attacking the physics, not the code

Every defence so far can be correct in software and still fail, because software runs on physical hardware. That hardware takes time, draws power, and only works within its rated voltage and clock. Two families of attack use that:

- **Side channels** *observe*: they measure something the device gives off and work out a secret from it.
- **Fault injection** *disturbs*: it pushes the device outside its limits for a moment so it makes a mistake.

This Lesson explains how they work so you recognise them and know what's realistic. Both need care and the right equipment; practise only on hardware you own.

## Timing

Consider a PIN check that compares byte by byte and stops at the first wrong one. A wrong first digit fails fastest; a right first digit and a wrong second takes slightly longer. Measure the response time for each possible first digit and the slowest one is right. Then the second. A six-digit PIN that would take a million guesses takes sixty.

The fix is a **constant-time comparison**: always compare every byte and combine the results, so the time doesn't depend on where the difference is.

## Power analysis

A processor's current draw changes with what it's doing and with the data it handles. Moving a byte with many 1 bits costs slightly more than one with many 0 bits. Measure the current with a small resistor in the supply line and an oscilloscope, and:

- **Simple power analysis** reads operations straight off one trace. Some naive implementations show each key bit as a visibly different operation.
- **Correlation power analysis** records thousands of traces of the device encrypting known data, then tests each guess for a key byte against them. The right guess correlates with the measurements; the wrong ones don't. Key bytes fall one at a time.

Electromagnetic emissions carry the same information and can be measured with a probe held near the chip.

## Fault injection

A processor checks its decisions in hardware that needs a stable supply and clock. Disturb either for a few nanoseconds at the right moment and an instruction can be skipped or produce the wrong result:

- **Voltage glitching:** briefly pulling the core supply down.
- **Clock glitching:** inserting one too-short clock cycle.
- **Electromagnetic and laser fault injection:** disturbing part of the chip from outside its package.

The target is usually a single [branch](term:branch): the one after a signature check, a PIN comparison or a readout-protection test at power-up. Skip it and the device takes the success path. Finding the timing takes many attempts, so attackers trigger on something observable (a UART character, a pin changing) and sweep the delay and width automatically.

## What designers do

- **Constant-time code** for every comparison involving secrets.
- **Masking and hardware crypto** that's designed to leak less, with countermeasures certified for it.
- **Redundant checks**: verify twice, compare a result against its complement, and use values like `0x5A5A` for success rather than `1` so one flipped bit isn't enough.
- **Random delays** before sensitive operations, so the attacker can't time a glitch.
- **Glitch and tamper detectors** that reset or wipe the chip when the supply or clock misbehaves.

## Recap

- Side channels measure timing, power or emissions to learn secrets; fault injection disturbs voltage, clock or the die to cause mistakes.
- Early-exit comparisons leak through timing; data-dependent power leaks keys through correlation.
- Glitches usually aim to skip one branch: the signature check, the PIN check, the protection test.
- Countermeasures are constant-time code, hardened crypto, redundant checks, random delays and detectors.
