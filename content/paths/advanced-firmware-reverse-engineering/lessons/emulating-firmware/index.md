---
title: Emulating firmware
summary: Run firmware without its hardware, from a single function in Unicorn to a whole image in QEMU or a rehosting framework, and deal with the peripherals it expects.
minutes: 15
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

## A worked example: running one function in Unicorn

A door controller's firmware decodes its config with a function at `0x08001234` that takes a buffer and a length. Emulating it in Python:

```python
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_THUMB
from unicorn.arm_const import UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_LR, UC_ARM_REG_SP

FLASH, RAM = 0x08000000, 0x20000000
fw = open("fw.bin", "rb").read()
mu = Uc(UC_ARCH_ARM, UC_MODE_THUMB)
mu.mem_map(FLASH, 0x100000)
mu.mem_map(RAM, 0x20000)
mu.mem_write(FLASH, fw)

buf = RAM + 0x1000
mu.mem_write(buf, bytes.fromhex("8a1f33c0e15d"))   # the encoded config, copied from the dump
mu.reg_write(UC_ARM_REG_R0, buf)                  # argument 1: buffer
mu.reg_write(UC_ARM_REG_R1, 6)                    # argument 2: length
mu.reg_write(UC_ARM_REG_SP, RAM + 0x10000)
mu.reg_write(UC_ARM_REG_LR, 0xDEAD0000 | 1)       # a return address we'll recognise
mu.mem_map(0xDEAD0000, 0x1000)

mu.emu_start(0x08001234 | 1, 0xDEAD0000)          # | 1: Thumb
print(mu.mem_read(buf, 6))
```

The function runs on your computer exactly as on the chip, and the decoded bytes come out. If it calls other functions, they run too, as long as they only touch memory you mapped; if it touches a peripheral, add a hook that returns what it needs.

## Choosing a tool

| Need | Tool |
| --- | --- |
| Run one function, decode data, brute-force a small check | Unicorn (Python) |
| Run a Linux program from an extracted filesystem | `qemu-<arch>-static` with `chroot` |
| Boot a Linux firmware image | QEMU system mode with a similar board; firmware-rehosting frameworks for routers |
| Run a whole microcontroller image | QEMU (if the board is supported), Renode (models many microcontrollers and boards), rehosting frameworks |
| Debug emulated code | QEMU's or Renode's GDB stub with GDB and your disassembler |

**Renode** deserves a mention: it models many common microcontrollers and their peripherals out of the box, and new peripherals can be described in a small scripting language. For supported chips it often runs real firmware with little effort.

## Recap

- Emulation lets you run, observe and repeat firmware without the device, and enables fuzzing.
- Unicorn runs a single function: map memory, load the image, set arguments, run, read the result.
- QEMU runs whole systems; embedded Linux programs often run in user mode.
- Microcontroller firmware needs its peripherals faked: patch reads, model peripherals, or use a rehosting framework.
- Unicorn runs single functions from a script; QEMU runs Linux programs and systems; Renode models many microcontrollers; rehosting frameworks fill the gaps.
