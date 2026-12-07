---
title: Secure boot and the chain of trust
summary: How a device decides whether to run its firmware, what a root of trust is, and the mistakes that let unsigned code run anyway.
minutes: 16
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

::figure[A chain of trust. The boot ROM checks the bootloader against a key hash in fuses; each stage then checks the next.]{src="./chain-of-trust.svg" alt="Three boxes in a row joined by arrows labelled verifies: Boot ROM (in the chip, unchangeable, reads the key hash), Bootloader (signed by the vendor, holds keys for the next stage), Kernel or application (signed by the vendor). Below the boot ROM, OTP fuses hold the hash of the public key, a secure-boot-on flag and an anti-rollback counter. A note says the root of trust is the ROM code plus the fused key hash; if either can be changed, every later check can be removed; each stage must verify the next and check its version against the rollback counter."}

Each stage checks the next before jumping to it. The first link, the **root of trust**, must be something an attacker can't change: code in mask ROM inside the chip, plus a public key hash burned into one-time-programmable fuses. If the first stage can be replaced, every later check can be removed with it.

## What the pieces are called

Every vendor has its own names for the same ideas:

| Platform | Secure boot feature | Where the root key lives | Notes |
| --- | --- | --- | --- |
| ESP32 | Secure Boot v2 (RSA-PSS or ECDSA) | Key digests in eFuses | Often paired with flash encryption; status readable with `espefuse summary` |
| STM32 (many families) | Secure boot via a secure bootloader (SBSFU, TF-M) or the ROM's secure boot (newer parts) | Option bytes, OTP or the secure firmware | Readout protection and write protection set separately |
| Nordic nRF52/nRF53 | Immutable bootloader plus MCUboot | Bootloader and key in protected flash | APPROTECT closes debug |
| NXP i.MX | High Assurance Boot (HAB) or AHAB | Hash of the key table in fuses | "Closed" configuration enforces it |
| RP2350 | Secure boot in the boot ROM | Key hash in OTP | The RP2040 has none |
| Embedded Linux with U-Boot | Verified boot of FIT images | Public key in U-Boot's device tree | Only as strong as whatever verifies U-Boot |
| Android | Android Verified Boot (AVB) | A key in the bootloader or hardware | Measures and verifies each partition |
| PCs | UEFI Secure Boot | Key databases in firmware | A related idea on larger systems |

**Measured boot** is a related idea: instead of refusing unsigned code, each stage records a hash of the next into a secure register (for example a TPM), so a remote server can later check what ran. Many systems combine both.

### Keys over a product's life

A good design plans for keys that must change: several key slots in fuses, a way to **revoke** a key that leaked, and separate keys for development and production. Products signed with a **development key** (sometimes a well-known sample key from a vendor's SDK) are a recurring finding: the "signature" proves nothing if anyone can make one.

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

An assessment of secure boot answers a short list of questions, each with a test:

| Question | How to find out | What the answer means |
| --- | --- | --- |
| Does the chip support secure boot? | Datasheet or reference manual: "secure boot", "HAB", "verified boot" | If not, the image can't be protected at boot; look at what else protects it |
| Is it enabled on this unit? | Fuse or option-byte status (vendor tools read it), boot log messages | Supported but off is the most common finding |
| Does a modified image boot? | Change one byte in a non-critical place (a version string), write it back, reboot | If it boots, nothing verifies that region |
| Which stages are verified? | Modify each stage in turn: bootloader, kernel, filesystem | A gap anywhere breaks the chain from that point on |
| Which key signs the images? | Compare the public key or its hash with known SDK sample keys | A sample or shared development key means no real protection |
| Is rollback prevented? | Install an older signed image | If it boots, old vulnerabilities come back |
| Do recovery and update paths check the same way? | Use the recovery mode with a modified image | Recovery modes are often weaker than normal boot |
| Is debug closed after boot? | See [Debug lockdown](lesson:embedded-security/debug-lockdown) | An open debug port bypasses boot checks entirely |

On an ESP32, for example, `espefuse.py summary` reads (without changing anything) whether secure boot and flash encryption are enabled and which key digests are burned. Many vendors provide a similar read-only status command; use read-only commands only, since fuse writes are permanent.

The [bootloader](term:bootloader)'s console messages often help too: lines such as `Verifying signature… OK`, `secure boot enabled`, or warnings that verification is disabled.

## Try it on the Bench

[Get past a door lock's secure boot](lab:skip-the-signature) gives you a door lock whose bootloader checks an RSA signature on the application. Patch the application and watch the bootloader refuse it, then change the bootloader itself, which nothing verifies.

## What good looks like

- Secure boot **enabled and locked** in fuses at manufacture, with production keys kept in a hardware security module.
- **Every stage verified**, including the root filesystem (for example with dm-verity on Linux).
- **Rollback protection** with a counter in fuses or protected storage.
- **Debug closed** or authenticated in production.
- Verification code that **parses as little as possible** before checking, and **copies the image into RAM before verifying**, so what was checked is what runs.

## Going further

- Read your target chip's secure boot application note: vendors document the configuration steps, which tell you what a correctly configured device looks like.
- Read MCUboot's design documentation as a clear example of a secure bootloader for microcontrollers.

## Recap

- Secure boot runs only signed code: the device checks a signature with a public key it trusts.
- Each stage verifies the next, starting from a root of trust in ROM and fuses.
- Real failures are in the implementation: disabled, skippable, time-of-check bugs, parsing before checking, rollback, and open debug ports.
- Every platform names the parts differently; the questions are the same: supported, enabled, which stages, which key, rollback, recovery paths, debug.
- Read fuse status with read-only tools; development or sample keys mean the signature proves nothing.
