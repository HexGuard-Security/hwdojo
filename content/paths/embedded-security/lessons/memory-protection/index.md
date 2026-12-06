---
title: Memory protection on microcontrollers
summary: How an MPU, execute-never regions, stack canaries and privilege levels limit what a bug can do, and how attackers work around them.
minutes: 9
status: draft
---
## A bug is not yet an exploit

Firmware written in C has memory bugs: a length that isn't checked, a buffer that's too small. On a microcontroller with no protection, a bug that lets you write past a buffer usually lets you run anything you like, because every byte of memory is readable, writable and executable by every piece of code.

Memory protection doesn't remove bugs. It makes each one harder to turn into control of the device.

## The memory protection unit

Many 32-bit microcontrollers have an **MPU**: a small table of regions, each with its own permissions. A typical setup:

| Region | Read | Write | Execute |
| --- | --- | --- | --- |
| Flash (code) | Yes | No | Yes |
| RAM (data, [stack](term:stack)) | Yes | Yes | No |
| Peripherals | Yes | Yes | No |
| Bootloader and keys | Privileged only | No | Privileged only |

With this in place, code you inject into RAM through an overflow won't run: fetching an instruction from a no-execute region raises a fault. Writing to flash through a stray pointer faults too.

An MPU is not an MMU: there's no virtual memory, just a few fixed regions. Larger application processors have a full MMU and use the same idea (no page both writable and executable) with much finer control.

## Privilege levels

Cores such as ARM Cortex-M can run code as **privileged** (full access, used by an RTOS kernel) or **unprivileged** (limited by the MPU). A network stack running unprivileged can be compromised without the attacker reaching the keys or the flash controller. Some cores go further with a separate secure world (on ARM, TrustZone), where keys and crypto live in code the normal firmware can call but not read.

## Stack canaries

A **canary** is a random value placed between a function's local buffers and its saved return address. Before returning, the function checks the canary is unchanged. A linear overflow that reaches the return address must overwrite the canary on the way, so the program stops instead of jumping to the attacker's address.

## How attackers work around it

- **It's switched off.** MPU configuration is optional, and many products never enable it. Look in the startup code for writes to the MPU registers; their absence tells you a lot.
- **Code reuse.** If injected code can't run, reuse code that's already there. Chaining small existing instruction sequences that each end in a return (*return-oriented programming*) needs no executable RAM at all.
- **Data-only attacks.** Overwrite a flag, a length or a pointer instead of code: `is_admin = 1` needs no execution.
- **Canaries that aren't random.** A canary fixed at build time, or seeded from a predictable value at boot, can simply be written back with the overflow.
- **Everything privileged.** Bare-metal firmware often runs entirely privileged, so the MPU's rules can be rewritten by the same bug they're meant to contain.

## Recap

- Memory protection limits what a memory bug can do; it doesn't remove the bug.
- An MPU sets per-region permissions: code not writable, data not executable, secrets privileged.
- Privilege levels and secure worlds keep a compromised task away from keys.
- Canaries catch linear stack overflows; attackers respond with code reuse, data-only attacks, predictable canaries, or firmware that runs everything privileged.
