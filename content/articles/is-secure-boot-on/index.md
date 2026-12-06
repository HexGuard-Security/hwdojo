---
title: Is secure boot actually on? Five checks
summary: A chip that supports secure boot isn't necessarily using it. Five quick checks tell you whether a device really verifies its firmware, and where the check might be weak.
status: draft
cover: ./cover.svg
coverAlt: A boot chain drawn as three boxes, Boot ROM, bootloader and application, joined by arrows labelled verify, with a question mark over the first arrow
related:
  - lesson:embedded-security/secure-boot
  - lesson:embedded-security/debug-lockdown
  - term:secure-boot
  - term:efuse
  - term:readout-protection
---
Datasheets love the phrase "supports [secure boot](term:secure-boot)". It's true of most modern chips, and it tells you almost nothing about the product in your hands. Turning secure boot on usually means programming keys and blowing [fuses](term:efuse) on the production line, and plenty of manufacturers skip that step. Before you plan an attack around a signature check, find out whether there is one.

## 1. Change one harmless byte

The most direct test. Dump the firmware, change something that can't break it, such as a letter in a version string or a log message, write it back and power up.

- **It boots and shows your change:** nothing verified the image. You're done with this list.
- **It refuses, resets, or drops into a recovery mode:** something checks. Keep going to learn what.

Keep the original dump. If the check is real, you'll need it to recover.

## 2. Read the boot log

Connect to the console and watch a normal boot. Bootloaders that verify images usually say so: lines about signatures, hashes, "verified", "authenticated", key IDs. Just as useful is what you see when check 1 fails: a message naming the failed stage tells you which link in the chain does the checking.

## 3. Look for the key in the image

A verifying bootloader needs a public key, or a hash of one, to check against. Look in the bootloader for a block of high-entropy bytes of the right size (for example 32 bytes for a key hash, 256 for an RSA-2048 modulus) next to calls into crypto code. A bootloader with no key and no crypto routines isn't verifying anything.

## 4. Check the fuses or option bytes

On microcontrollers, secure boot and [readout protection](term:readout-protection) settings live in fuses or option bytes that a debug probe can often read even when flash is protected. The reference manual says which bits mean what. Unblown secure-boot fuses on a production unit mean the boot ROM isn't enforcing anything, whatever the later stages do.

## 5. Try the side doors

Even with verification on, ask how else code gets onto the device:

- An **update mode** (USB, serial or network) that writes images: does it check them the same way?
- A **debug port** that still answers: if you can halt the core after boot, you don't need to get past the signature check.
- **Older firmware versions**: if a validly signed old image with a known bug installs, there's no rollback protection.

## What the answers tell you

If check 1 boots your change, secure boot is off. If it doesn't, checks 2 to 4 tell you who verifies and with what, and check 5 tells you whether you need to beat the check at all. Often the cheapest path isn't through the signature check but around it.
