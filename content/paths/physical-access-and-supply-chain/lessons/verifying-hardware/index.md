---
title: Verifying the hardware you have
summary: Practical ways to check that a device and its parts are what they claim to be, from photographs and part IDs to firmware comparison and attestation.
minutes: 7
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
