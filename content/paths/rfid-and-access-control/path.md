---
title: RFID, NFC and access control
level: CHH
icon: key
summary: "How contactless cards and tags really work, from 125 kHz ID credentials to ISO 14443 and NFC, MIFARE and DESFire security, the readers, Wiegand and OSDP links behind a door, and how to assess an access control system."
status: draft
modules:
  - slug: cards
    title: Cards and tags
    items:
      - lesson: how-tags-talk
      - lesson: low-frequency-credentials
      - lesson: iso-14443-and-nfc
      - lesson: mifare-and-desfire
  - slug: systems
    title: Readers and systems
    items:
      - lesson: readers-and-controllers
      - lab: sniff-the-wiegand
      - lesson: assessing-access-control
---
Contactless cards open doors, pay for trains, unlock printers and tell a coffee machine its capsule is genuine. Most people never think about what's inside them. For a hardware hacker, they're a perfect study: a tiny chip, a radio link a few centimetres long, a reader that's an embedded device on a wall, and a system whose security depends on what that reader actually checks.

[Wireless basics](path:wireless-basics) introduced RFID and NFC. This Path goes down to the bits. The first Module covers how tags and readers exchange data, the ID-only credentials still common at 125 kHz, the ISO 14443 protocol behind NFC, and the security models of the MIFARE and DESFire families. The second follows the card number from the reader to the controller over Wiegand or OSDP, and ends with a method for assessing an access control system you're authorised to test.

Everything here is for understanding, assessing and improving systems you own or have written permission to test. Copying someone else's credential, or testing a building's doors without permission, is illegal in most places; [Legal and ethical hardware hacking](lesson:getting-started/legal-and-ethics) applies throughout.
