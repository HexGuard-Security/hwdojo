---
title: RFID and NFC
summary: How cards and tags are powered by the reader, the difference between low-frequency and 13.56 MHz systems, and why some cards can be copied and others can't.
minutes: 8
status: draft
---
## Powered by the reader

RFID tags and NFC cards usually have **no battery**. The reader's antenna creates a magnetic field; the tag's coil picks up enough energy from it to run a tiny chip, which answers by changing how much it loads the field. That's why they only work within a few centimetres, and why the same reader can power and read thousands of different cards.

## Two families

**Low frequency, 125 kHz.** Common in older door access systems, animal tags and some key fobs. Many of these tags simply transmit a fixed ID number whenever they're powered. There's no secret: read the ID, and a writable blank tag can be programmed with the same number. The door can't tell the difference.

**High frequency, 13.56 MHz.** Used by modern access cards, transport cards, payment cards and phones (NFC). These chips can do more: memory divided into sectors, access keys, and in better cards real cryptography with mutual authentication.

## Why some cards can be copied and others can't

- **ID-only cards**, at either frequency, are copyable: the reader trusts a number anyone can read.
- **Cards with broken cryptography.** Some widely deployed 13.56 MHz card families use proprietary ciphers that were reverse engineered and broken years ago; their keys can be recovered with a reader and some time.
- **Default keys.** Even on cards with sound cryptography, the system may leave sector keys at the manufacturer default.
- **Modern secure cards** use standard ciphers like AES with per-card keys diversified from a master key. Without the key, the card can't be cloned.

The question for any access system is the same: **what does the reader actually check?** If it reads only the card's serial number, the strength of the card's cryptography doesn't matter.

## NFC on devices

NFC appears on embedded devices too: tap-to-pair, configuration by phone, tags inside consumables (printer cartridges, filters) that the device checks to confirm they're genuine. Those tags often hold a counter or an ID, and the device's check is only as strong as its firmware's logic.

## The reader is hardware too

An access control reader on a wall is an embedded device: its wiring to the door controller often uses a simple, unencrypted protocol carrying the card number. And its board has the same interfaces you've learned to find in earlier Paths.

## Tools

General-purpose RFID research tools read, emulate and write both families; a phone can read many 13.56 MHz cards with an NFC app. Writable "magic" blank cards let you test whether a system would accept a copy.

## Recap

- Tags are powered by the reader's field, so they work only at close range.
- 125 kHz tags are often ID-only and easy to copy; 13.56 MHz cards range from ID-only to strong cryptography.
- Copyability depends on the card's crypto, its keys, and above all what the reader checks.
- NFC on devices, and the reader hardware itself, are attack surfaces too.
