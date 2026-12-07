---
title: Emulating firmware
summary: Run firmware without its hardware, from a single function in Unicorn to a whole image in QEMU or a rehosting framework, and deal with the peripherals it expects.
minutes: 10
status: draft
---
## Why run it at all

Reading code tells you what it might do. Running it tells you what it does, and lets you change inputs, watch memory, and repeat a thousand times. Emulation also means you don't risk bricking a device you only have one of, and it's what makes fuzzing possible.

The [Bench](lesson:getting-started/how-labs-work) is an emulator: real firmware running on modelled chips. The tools below do the same thing on your own machine for any image.

## Emulating one function

Often you don't need the whole device: just the function that decodes a key or checks a password. **Unicorn** is a CPU emulator library (from QEMU's core) with Python bindings:

1. Map memory regions where the firmware expects them: flash at its load address, some RAM.
2. Copy the image in.
3. Set registers for the function's arguments (per the [calling convention](term:calling-convention)) and a return address you'll recognise.
4. Run from the function's start until it returns, then read the result.

That's enough to run a deobfuscation routine over every encrypted string, or to brute-force a short PIN check without the device's retry delay.

## Emulating a whole image

**QEMU** emulates whole systems, including some microcontroller boards. For embedded Linux firmware, QEMU's user mode can run a single program from the extracted filesystem (with `chroot`), and its system mode can sometimes boot the whole thing with a similar board's kernel. Frameworks built on QEMU automate this for router-style firmware.

Microcontroller firmware is harder because QEMU only models a few boards, and your firmware touches peripherals QEMU doesn't know.

## The peripheral problem

Firmware waits for hardware: it polls a status bit that never sets, or waits for an interrupt that never comes. Options, from quick to thorough:

- **Patch around it**: hook the read and return the value the code wants (`TXE = 1`).
- **Model the peripheral** minimally: a UART that prints what's written, a timer that ticks.
- **Rehosting frameworks** (research tools such as HALucinator, Fuzzware, P2IM) model peripherals automatically, either by replacing the vendor's driver library calls with handlers or by learning what values each register read needs.

Each step trades accuracy for effort; pick the least that gets your target code running.

## What to watch

Once it runs, hook memory accesses and function entries: log every call to the logging function, dump buffers before and after a decryption routine, and stop when execution reaches the code you care about. A GDB stub (QEMU has one) lets you debug with the same tools you'd use on real hardware.

## Recap

- Emulation lets you run, observe and repeat firmware without the device, and enables fuzzing.
- Unicorn runs a single function: map memory, load the image, set arguments, run, read the result.
- QEMU runs whole systems; embedded Linux programs often run in user mode.
- Microcontroller firmware needs its peripherals faked: patch reads, model peripherals, or use a rehosting framework.
