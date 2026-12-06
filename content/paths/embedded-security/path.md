---
title: "Embedded security: how devices defend themselves"
level: CHH
icon: lock
summary: How devices protect their firmware, debug ports, memory and keys, and the ways each defence tends to fail.
status: draft
modules:
  - slug: trust-at-boot
    title: Trust at boot
    items:
      - lesson: secure-boot
      - lab: skip-the-signature
      - lesson: debug-lockdown
  - slug: protecting-a-running-device
    title: Protecting a running device
    items:
      - lesson: memory-protection
      - lesson: keys-and-storage
      - lesson: side-channels-and-faults
---
The earlier Paths got into devices that barely defended themselves: an open console, a readable flash chip, a debug port that answered anyone. Many devices do better. This Path looks at the defences you'll meet: verified boot, locked debug ports, memory protection, protected keys. For each one it covers what it promises, how it works, and where it usually breaks.

It's written from the attacker's side, but the same knowledge tells a designer what to get right. No special equipment is needed: everything here is reading and reasoning, with the Bench Labs from earlier Paths for practice.
