---
title: Advanced firmware reverse engineering
level: CHH
icon: binary
summary: Read real microcontroller firmware with confidence. Name the peripherals it touches, find its way around an RTOS, run it without the hardware, compare updates to find what was fixed, and fuzz it for new bugs.
status: draft
modules:
  - slug: understand-it
    title: Understanding real firmware
    items:
      - lesson: peripherals-and-memory-maps
      - lesson: rtos-firmware
  - slug: run-and-compare
    title: Running, comparing and fuzzing
    items:
      - lesson: emulating-firmware
      - lesson: diffing-firmware-updates
      - lab: find-the-fix
      - lesson: fuzzing-embedded-code
---
[Firmware reverse engineering](lesson:firmware-reverse-engineering/arm-thumb-basics) got you reading functions and beating a single check in a small image. Real firmware is bigger: hundreds of functions, a real-time operating system juggling tasks, and code that spends most of its time talking to hardware registers.

This Path gives you the techniques for that scale. You'll turn raw addresses into named peripherals, find the tasks and queues of an RTOS, run firmware in an emulator so you can watch and change it, compare two versions of an update to see what a vendor fixed, and fuzz parsers to find bugs nobody has reported.

You need Ghidra (or another disassembler) and a Linux machine. The Labs from earlier Paths make good practice targets.
