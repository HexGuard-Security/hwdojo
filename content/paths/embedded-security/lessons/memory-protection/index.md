---
title: Memory protection on microcontrollers
summary: How an MPU, execute-never regions, stack canaries and privilege levels limit what a bug can do, and how attackers work around them.
minutes: 15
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

### TrustZone on Cortex-M

On Armv8-M cores (Cortex-M23, M33, M55), **TrustZone** splits the chip into a **secure** and a **non-secure** world. The **SAU** (Security Attribution Unit) and the chip's own controllers mark each memory region and peripheral as secure or not. Non-secure code (the application, the network stack) can only enter secure code through designated entry points (non-secure-callable "veneers", marked by an `SG` instruction). Keys, crypto and secure storage live on the secure side, typically in Trusted Firmware-M. A bug in the application then reaches only non-secure memory.

## Stack canaries

A **canary** is a random value placed between a function's local buffers and its saved return address. Before returning, the function checks the canary is unchanged. A linear overflow that reaches the return address must overwrite the canary on the way, so the program stops instead of jumping to the attacker's address.

## Linux devices: the same ideas, more of them

Embedded Linux devices get the protections of a full operating system, but only if the build turns them on:

| Mitigation | What it does | How to check a binary |
| --- | --- | --- |
| NX / DEP | Stack and heap not executable | `checksec`, or `readelf -l` (GNU_STACK without E) |
| ASLR | Randomises where libraries, stack and heap load | `/proc/sys/kernel/randomize_va_space` on the device; PIE binaries |
| PIE | Lets the program itself load at a random address | `checksec`; `file` says "pie executable" |
| Stack protector | Canaries in functions with buffers | `checksec`; imports `__stack_chk_fail` |
| RELRO | Makes the dynamic linking tables read-only | `checksec` (Partial or Full) |
| FORTIFY_SOURCE | Replaces risky calls with checked versions | Imports such as `__memcpy_chk` |

A typical result on an older router's web server:

```
$ checksec --file=usr/sbin/httpd
RELRO       STACK CANARY     NX           PIE      FORTIFY
No RELRO    No canary found  NX disabled  No PIE   No
```

Every protection off: a memory bug in that program is much easier to turn into code execution than on a modern desktop. That table is a finding in itself, and the recommendation is a build change.

## Checking a microcontroller image

For bare-metal or RTOS firmware, look for the configuration in the image:

- **MPU set-up:** writes to the MPU registers at `0xE000ED90` to `0xE000EDA0` (RNR, RBAR, RASR on Armv7-M; RBAR/RLAR on Armv8-M) during start-up. No writes means no MPU.
- **Canaries:** references to `__stack_chk_guard` and `__stack_chk_fail`, and where the guard value comes from (a hardware random number generator at boot, or a constant).
- **Privilege:** whether the RTOS runs tasks unprivileged (FreeRTOS-MPU and Zephyr's user mode do; most configurations don't).
- **TrustZone:** an `SG` instruction region and a secure image, on Armv8-M parts.

## How attackers work around it

- **It's switched off.** MPU configuration is optional, and many products never enable it. Look in the startup code for writes to the MPU registers; their absence tells you a lot.
- **Code reuse.** If injected code can't run, reuse code that's already there. Chaining small existing instruction sequences that each end in a return (*return-oriented programming*) needs no executable RAM at all.
- **Data-only attacks.** Overwrite a flag, a length or a pointer instead of code: `is_admin = 1` needs no execution.
- **Canaries that aren't random.** A canary fixed at build time, or seeded from a predictable value at boot, can simply be written back with the overflow.
- **Everything privileged.** Bare-metal firmware often runs entirely privileged, so the MPU's rules can be rewritten by the same bug they're meant to contain.

## What good looks like

- MPU or TrustZone **configured**, with code read-only, data non-executable, and secrets reachable only from privileged or secure code.
- **Network-facing code unprivileged**, separated from keys and flash control.
- Canaries seeded from a **hardware random source** at boot.
- On Linux, **every mitigation on** (NX, PIE with ASLR, full RELRO, stack protector, FORTIFY_SOURCE) and services running as non-root users.
- Where possible, **memory-safe languages** (such as Rust) for parsers and network code, removing the bug class altogether.

## Going further

- Run `checksec` across every binary in an extracted filesystem (`checksec --dir=rootfs`) and compare products from different vendors.
- Read the MPU chapter of the Armv7-M or Armv8-M architecture reference manual, or your RTOS's memory protection guide.

## Recap

- Memory protection limits what a memory bug can do; it doesn't remove the bug.
- An MPU sets per-region permissions: code not writable, data not executable, secrets privileged.
- Privilege levels and secure worlds keep a compromised task away from keys.
- Canaries catch linear stack overflows; attackers respond with code reuse, data-only attacks, predictable canaries, or firmware that runs everything privileged.
- TrustZone on Armv8-M separates a secure world for keys and crypto.
- On Linux, check NX, ASLR and PIE, RELRO, canaries and FORTIFY with checksec; on microcontrollers, look for MPU register writes and canary symbols.
