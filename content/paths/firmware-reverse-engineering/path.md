---
title: Firmware reverse engineering
level: CHH
icon: binary
summary: Read the machine code a microcontroller runs, find the check that guards a feature, work out what it wants, and patch it when you can't.
status: draft
modules:
  - slug: read-the-code
    title: Reading machine code
    items:
      - lesson: arm-thumb-basics
      - lesson: loading-into-ghidra
      - lesson: reading-functions
  - slug: beat-the-check
    title: Beating a check
    items:
      - lesson: finding-a-check
      - lab: reverse-the-pin
      - lesson: patching-firmware
      - lab: patch-the-check
---
Firmware analysis finds what's in an image: files, strings, credentials. This Path reads the code itself. It starts with enough ARM Thumb assembly to follow a function, loads a raw microcontroller image into a disassembler, and works up to finding the comparison that guards a feature, working out what it wants, and changing it when the answer can't be found.

You need a computer with Ghidra (free, from the NSA's open-source release) or another disassembler. The images come from the Labs, so you'll know exactly what they are.
