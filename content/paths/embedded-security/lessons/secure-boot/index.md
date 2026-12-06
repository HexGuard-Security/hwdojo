---
title: Secure boot and the chain of trust
summary: How a device decides whether to run its firmware, what a root of trust is, and the mistakes that let unsigned code run anyway.
minutes: 10
status: draft
---
## The question every boot answers

When a device powers on, something decides which code runs next. On an unprotected device the answer is "whatever is in flash", which is why the [flash programmer](term:flash-programmer) and the [debug probe](term:debug-probe) were enough to change behaviour in earlier Paths. **Secure boot** changes the answer to "only code the manufacturer signed".

## Signatures, not secrets

Secure boot doesn't depend on hiding the firmware. It depends on a **digital signature**:

1. The manufacturer hashes the firmware image and signs the hash with a **private key** that never leaves their build system.
2. The device holds the matching **public key**, or a hash of it.
3. At boot, the device hashes the image it found, checks the signature with the public key, and runs the image only if the two agree.

Anyone can read the public key; it only lets you *check* signatures. Without the private key you can't make a valid signature for a modified image. Encryption is a separate, optional layer: a signed image can still be perfectly readable.

## The chain of trust

A device rarely boots in one step. A typical chain:

```
Boot ROM ──verifies──▶ bootloader ──verifies──▶ kernel or application
```

Each stage checks the next before jumping to it. The first link, the **root of trust**, must be something an attacker can't change: code in mask ROM inside the chip, plus a public key hash burned into one-time-programmable fuses. If the first stage can be replaced, every later check can be removed with it.

## Where it breaks

The cryptography is rarely the weak part. The implementation around it is:

- **Not turned on.** Many chips support secure boot, but it's enabled by blowing a fuse at the factory. Plenty of products ship with it off. The first thing to check is whether an unsigned image boots at all.
- **A check that can be skipped.** The verify routine returns a result and a single [branch](term:branch) decides what happens next. If the bootloader itself isn't verified, patch that branch and the check is gone, exactly as you patched a PIN check.
- **Checking one thing, running another.** The image is read from flash, verified, then read *again* to run it. Swap the flash contents between the two reads and the device runs code it never checked (a *time-of-check to time-of-use* bug).
- **Parsing before verifying.** Headers, lengths and offsets are read before the signature is checked. A length field that overflows a buffer gives code execution before any signature matters.
- **Rollback.** An old, signed, vulnerable image is still validly signed. Without an anti-rollback counter (often fuses), an attacker installs the old version and uses its known bug.
- **Debug left open.** If the [SWD](term:swd) or [JTAG](term:jtag) port still works after boot, you don't need to defeat secure boot: halt the core and change memory directly. That's the next Lesson.
- **Glitching the decision.** A precisely timed voltage or clock glitch can make the processor skip the branch. That's covered in the last Lesson.

## What to look for on a target

- Does the chip support secure boot, and does the datasheet say how it's enabled (fuses, option bytes)?
- Does the [bootloader](term:bootloader) print anything about verification on the console?
- Does a one-byte change to the firmware still boot? If yes, there's no verification at all.
- Is there a recovery or update mode that accepts images, and does it check them the same way?

## Try it on the Bench

[Get past a door lock's secure boot](lab:skip-the-signature) gives you a door lock whose bootloader checks an RSA signature on the application. Patch the application and watch the bootloader refuse it, then change the bootloader itself, which nothing verifies.

## Recap

- Secure boot runs only signed code: the device checks a signature with a public key it trusts.
- Each stage verifies the next, starting from a root of trust in ROM and fuses.
- Real failures are in the implementation: disabled, skippable, time-of-check bugs, parsing before checking, rollback, and open debug ports.
