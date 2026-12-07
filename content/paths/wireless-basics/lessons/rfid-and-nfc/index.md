---
title: RFID and NFC
summary: How cards and tags are powered by the reader, the difference between low-frequency and 13.56 MHz systems, and why some cards can be copied and others can't.
minutes: 14
status: draft
---
## Powered by the reader

RFID tags and NFC cards usually have **no battery**. The reader's antenna creates a magnetic field; the tag's coil picks up enough energy from it to run a tiny chip, which answers by changing how much it loads the field. That's why they only work within a few centimetres, and why the same reader can power and read thousands of different cards.

## Two families

**Low frequency, 125 kHz.** Common in older door access systems, animal tags and some key fobs. Many of these tags simply transmit a fixed ID number whenever they're powered. There's no secret: read the ID, and a writable blank tag can be programmed with the same number. The door can't tell the difference.

**High frequency, 13.56 MHz.** Used by modern access cards, transport cards, payment cards and phones (NFC). These chips can do more: memory divided into sectors, access keys, and in better cards real cryptography with mutual authentication.

### Standards and card families

| Frequency | Standard | Common families | Security |
| --- | --- | --- | --- |
| 125 kHz | Proprietary formats | EM4100, HID Prox, Indala | ID only: a number, no secret |
| 13.56 MHz | ISO/IEC 14443 A | MIFARE Classic | Proprietary cipher, publicly broken |
| 13.56 MHz | ISO/IEC 14443 A | MIFARE Ultralight, NTAG21x | Little or none; NTAG has an optional 32-bit password |
| 13.56 MHz | ISO/IEC 14443 A | MIFARE DESFire EV1/EV2/EV3, MIFARE Plus (SL3) | AES or 3DES with mutual authentication |
| 13.56 MHz | ISO/IEC 14443 B, FeliCa | Some transport and ID cards | Varies; FeliCa and many B cards use real crypto |
| 13.56 MHz | ISO/IEC 15693 (vicinity) | ICODE, library and laundry tags | Mostly ID and memory; some have passwords |
| 13.56 MHz | EMV (on ISO 14443) | Payment cards | Strong cryptography with per-transaction cryptograms |

**NFC** is the phone-friendly side of 13.56 MHz. The NFC Forum defines tag types (Type 2 for NTAG and Ultralight, Type 4 for DESFire and similar) and a data format, **NDEF**, for records such as a URL, a Wi-Fi configuration or text that a phone acts on when tapped.

## Why some cards can be copied and others can't

- **ID-only cards**, at either frequency, are copyable: the reader trusts a number anyone can read.
- **Cards with broken cryptography.** Some widely deployed 13.56 MHz card families use proprietary ciphers that were reverse engineered and broken years ago; their keys can be recovered with a reader and some time.
- **Default keys.** Even on cards with sound cryptography, the system may leave sector keys at the manufacturer default.
- **Modern secure cards** use standard ciphers like AES with per-card keys diversified from a master key. Without the key, the card can't be cloned.

The question for any access system is the same: **what does the reader actually check?** If it reads only the card's serial number, the strength of the card's cryptography doesn't matter.

## A worked example: your own tag

Reading a sticker tag you own with a phone app such as NXP TagInfo or NFC Tools shows something like:

```
IC type     : NTAG213 (NXP)
UID         : 04:A2:3B:1A:7C:61:80
Memory      : 180 bytes user memory, 45 pages of 4 bytes
NDEF        : URI record  https://example.com/plant-42
Protection  : none (password not set), not locked
```

Everything here is readable by any phone: the UID (fixed at manufacture), the URL, and the fact that the tag is unlocked, so anyone can rewrite the URL. That's fine for a tag that opens a plant's care page. A product that uses the same tag, unlocked, as proof that a filter cartridge is genuine, or to configure a device's Wi-Fi, has a finding.

## NFC on devices

NFC appears on embedded devices too: tap-to-pair, configuration by phone, tags inside consumables (printer cartridges, filters) that the device checks to confirm they're genuine. Those tags often hold a counter or an ID, and the device's check is only as strong as its firmware's logic.

## The reader is hardware too

An access control reader on a wall is an embedded device, and the link from it to the door controller matters as much as the card:

| Link | What it carries | Security |
| --- | --- | --- |
| Wiegand | The card number as pulses on two wires (D0, D1) | None: anyone with access to the wires reads every card number |
| RS-485 with a vendor protocol | Card data and reader commands | Varies; often unencrypted |
| OSDP | A standard RS-485 protocol | Supports Secure Channel (AES); only effective if enabled |

And its board has the same interfaces you've learned to find in earlier Paths: consoles, debug ports and flash holding its keys and configuration.

## What good looks like

- Cards with **standard cryptography** (AES-based families) and keys **diversified per card** from a master key held in the reader's secure element.
- Readers that **authenticate the card**, not just read its UID.
- **OSDP with Secure Channel**, or another encrypted link, between reader and controller, and readers that alarm when removed.
- No default keys anywhere in the system, and a plan for migrating away from older card families.

## Tools

General-purpose RFID research tools read, emulate and write both families; a phone can read many 13.56 MHz cards with an NFC app. Writable "magic" blank cards let you test whether a system would accept a copy.

## Going further

- Read the tags you own (transport card, building badge, product stickers) with a phone app and note which families they are; only read your own.
- Read the OSDP specification's overview of Secure Channel to see what a protected reader link looks like.

## Recap

- Tags are powered by the reader's field, so they work only at close range.
- 125 kHz tags are often ID-only and easy to copy; 13.56 MHz cards range from ID-only to strong cryptography.
- Copyability depends on the card's crypto, its keys, and above all what the reader checks.
- NFC on devices, and the reader hardware itself, are attack surfaces too.
- Know the families: ID-only 125 kHz, broken MIFARE Classic, AES-based DESFire; NFC phones read NDEF records from Type 2 and Type 4 tags.
- Wiegand carries card numbers in the clear; OSDP Secure Channel protects the reader link if enabled.
