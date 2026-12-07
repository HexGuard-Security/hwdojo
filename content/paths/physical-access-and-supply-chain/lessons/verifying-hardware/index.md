---
title: Verifying the hardware you have
summary: Practical ways to check that a device and its parts are what they claim to be, from photographs and part IDs to firmware comparison and attestation.
minutes: 13
status: draft
---
## Trust, but check

You can't prove a device is untouched. You can raise the cost of fooling you. Most checks compare what you have with something you trust: a reference unit, the manufacturer's published information, or a cryptographic statement from the device itself.

## Physical checks

- **Photograph and compare** both sides of the board with a reference unit or the manufacturer's images: part count, positions, markings, solder joints.
- **Check markings** for signs of relabelling: sanding marks, misaligned text, a logo that doesn't match the manufacturer's current one.
- **X-ray** boards and cables where it matters, to see inside chips and connectors.
- **Weigh** identical items: a cable with an implant is often slightly heavier.

## Electrical and logical checks

- **Read the IDs** chips report about themselves: a microcontroller's device ID over [SWD](term:swd), a flash chip's [JEDEC ID](term:jedec-id). They should match the marking and the datasheet.
- **Dump and compare the firmware** with a known-good copy or the vendor's published image. Differences outside the per-device area (serial numbers, keys) need explaining.
- **Watch the buses and power** for traffic or current draw the design doesn't explain.

## Cryptographic checks

Better devices can prove things about themselves:

- **Secure boot** confirms the firmware was signed by the vendor, assuming the [root of trust](term:root-of-trust) is sound.
- **Attestation:** the device signs a statement about its own state (which firmware it booted, its identity) with a key held in a [secure element](term:secure-element) or the chip's fuses. A server checks the signature and refuses devices that report something unexpected.
- **Genuine-part authentication:** some components (batteries, cartridges, modules) carry a small authentication chip the host checks.

## Methods compared

| Method | Catches | Misses | Effort |
| --- | --- | --- | --- |
| Visual comparison | Added or changed parts, rework | Changes inside chips, firmware changes | Low |
| Chip IDs | Substituted or counterfeit parts | Parts that fake their ID | Low |
| Firmware hash comparison | Any change to stored firmware | Changes in hardware that runs it; firmware served differently at run time | Medium |
| Secure boot | Unsigned firmware | A compromised signing key, hardware implants | None once designed in |
| Remote attestation | Unexpected firmware or identity, checked continuously by a server | A compromised root of trust | Designed in |
| X-ray | Hidden components | Changes within a die | High |

Layering a few cheap checks catches most real-world problems; the expensive ones are for high-value targets.

## A worked example: checking firmware against published hashes

A vendor publishes a SHA-256 for each partition of a release. With a verified, twice-read dump of the device (see [SPI and flash chips](lesson:wired-interfaces/spi-flash)) and the partition table from its boot log:

```
$ dd if=dump.bin of=kernel.bin bs=1 skip=$((0x50000)) count=$((0x130000))
$ dd if=dump.bin of=rootfs.bin bs=1 skip=$((0x180000)) count=$((0x580000))
$ sha256sum kernel.bin rootfs.bin
3f1a…9c02  kernel.bin        ← matches the vendor's value
9a1b…7f40  rootfs.bin        ← does not match
```

The kernel is what the vendor shipped; the root filesystem isn't. Before concluding anything, rule out the innocent explanations: the right release version, partition boundaries that include padding the vendor didn't hash, and a writable area mistaken for part of the read-only filesystem. Then unpack both the dump's filesystem and the vendor's image, and compare file by file (`diff -r`) to find exactly what differs.

## Receiving inspection

Organisations that buy devices for sensitive roles inspect them on arrival and keep a record:

| Field | Example |
| --- | --- |
| Item, model, serial | Router, model X, serial 2311004417 |
| Source and order | Authorised distributor, order 4471 |
| Packaging and seals | Intact, seal numbers match the delivery note |
| Visual check | Matches the reference photos |
| IDs read | SoC and flash IDs match the datasheet |
| Firmware | Version 2.1.4; partition hashes match the vendor's |
| Inspector and date | Initials, 2026-12-07 |

The same record is the start of a chain of custody if anything is found later (see [Keeping evidence](lesson:assessing-a-device/keeping-evidence)).

## What to do with a suspicious device

- Stop using it for anything sensitive.
- Keep it as it is: photograph, record IDs, dump memories, before changing anything.
- Report it to the vendor or the seller, with your evidence.

## Try it on the Bench

[Is this the firmware the vendor shipped?](lab:verify-the-firmware) gives you a router bought from a reseller. Read its flash cleanly, check each partition against the vendor's hashes, and find the file someone added.

## Recap

- Verification compares what you have with a reference, published information, or a signed statement from the device.
- Physical checks: photos, markings, X-ray, weight.
- Electrical checks: chip IDs, firmware dumps, bus and power behaviour.
- Cryptographic checks: secure boot, attestation, genuine-part authentication.
- Layer cheap checks; compare partition hashes after ruling out innocent differences, then diff the files.
- Inspect and record devices on arrival; the record starts a chain of custody.
