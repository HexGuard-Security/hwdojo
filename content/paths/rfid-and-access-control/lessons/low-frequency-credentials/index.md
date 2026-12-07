---
title: Low-frequency credentials
summary: The 125 kHz credentials still in many buildings, EM4100's 64-bit frame and HID Prox's Wiegand formats decoded bit by bit, why an ID-only card is only a number, writable emulator chips, and what to recommend instead.
minutes: 20
status: draft
---
## Still on the wall

125 kHz access cards date from the 1990s, but they're still everywhere: offices, car parks, gyms, apartment blocks, hotel back doors. They're cheap, readers last for decades, and replacing every card and reader in a building is expensive. For an assessor, they're also the simplest credentials to understand: most of them are a number, and nothing else.

## What an LF credential sends

When a typical LF tag enters a reader's field, it powers up and transmits a fixed bit pattern over and over, for as long as it stays in the field. There's no command from the reader, no challenge, and no secret. The common families:

| Family | Modulation | Payload | Notes |
| --- | --- | --- | --- |
| **EM4100 / EM4102** (EM Microelectronic) | ASK, Manchester, RF/64 | 40 bits: 8-bit version or customer code, 32-bit ID | The most common generic LF tag |
| **HID Prox** (ProxCard II, ISOProx, ProxKey) | FSK | A Wiegand-format number (26 to 37 bits), wrapped in HID's framing | Dominant in North American offices |
| **Indala** | PSK | Proprietary formats | Older Motorola/HID systems |
| **AWID, Pyramid, Keri, IoProx, Paradox** | Mostly FSK | Proprietary formats | Regional brands |
| **FDX-B** (ISO 11784/11785) | ASK, biphase | 38-bit national ID + 10-bit country code | Pet and livestock microchips |
| **HITAG, EM4305 and similar** | Various | Memory, passwords, sometimes crypto | Car immobilisers and some access systems; several older ciphers are publicly broken |

## Decoding EM4100

An EM4100 tag sends a 64-bit frame, built so the reader can find its start and check it:

| Bits | Content |
| --- | --- |
| 9 | Header: nine 1s (the data is arranged so nine 1s in a row can't appear anywhere else) |
| 50 | Ten rows of 4 data bits, each followed by an even-parity bit |
| 4 | Column parity: even parity over each of the four data columns |
| 1 | Stop bit: 0 |

The 40 data bits are usually shown as 10 hex digits, for example `0A 1B2C3D4E`: a version byte, then a 32-bit ID. Many readers and systems print only the last 24 or 32 bits, or show the ID in decimal, which is why the same card can appear as several different numbers in different systems. When you document a credential, record the raw hex as well as whatever the system displays.

## Wiegand formats: the 26-bit H10301

HID Prox cards (and many others) carry a number laid out in a **Wiegand format**, named after the wiring protocol readers use to send it to a controller. The best known is the **26-bit H10301** format:

::figure[The 26-bit H10301 format with facility code 123 and card number 4567. A leading even-parity bit and a trailing odd-parity bit protect the 8-bit facility code and 16-bit card number.]{src="./h10301.svg" alt="Twenty-six bits: 1 0111 1011 0001 0001 1101 0111 0. Bit 1 is parity. Bits 2 to 9 are the facility code, 01111011, which is 123. Bits 10 to 25 are the card number, hex 11D7, which is 4567. Bit 26 is parity. Bit 1 is even parity over bits 2 to 13, which contain seven ones, so it is 1. Bit 26 is odd parity over bits 14 to 25, which contain seven ones, so it is 0. Only 255 facility codes and 65,535 card numbers exist, and there is no secret: the number is the credential."}

| Bit | Meaning |
| --- | --- |
| 1 | Even parity over bits 2–13 |
| 2–9 | Facility code (0–255): meant to separate one site's cards from another's |
| 10–25 | Card number (0–65,535) |
| 26 | Odd parity over bits 14–25 |

**Worked example.** Decode `10111101100010001110101110`:

```text
bit 1          1                     even parity over bits 2–13
bits 2–9       0111 1011             facility code 0x7B = 123
bits 10–25     0001 0001 1101 0111   card number 0x11D7 = 4,567
bit 26         0                     odd parity over bits 14–25

check: bits 2–13 = 0111 1011 0001 → seven 1s; with the parity bit, eight: even ✓
       bits 14–25 = 0001 1101 0111 → seven 1s: already odd, so parity bit 0 ✓
```

Other common formats follow the same pattern with more bits:

| Format | Bits | Facility or company code | Card number |
| --- | --- | --- | --- |
| H10301 | 26 | 8 bits | 16 bits |
| H10306 | 34 | 16 bits | 16 bits |
| HID Corporate 1000 | 35 | 12-bit company ID | 20 bits |
| H10304 | 37 | 16 bits | 19 bits |
| Custom and "proprietary" formats | Varies | Assigned by the manufacturer for one customer | Varies |

Larger formats make numbers harder to guess and collisions between sites less likely, but they don't add a secret. A 37-bit card is copied as easily as a 26-bit one.

## Why ID-only means copyable

The reader trusts whatever number it receives. Anything that can transmit that number, in the right modulation, is indistinguishable from the original:

- **Writable emulator chips** (T5577, EM4305 and similar) can be configured to transmit almost any LF format. They're sold as blank cards, fobs and stickers, legitimately used to make spare keys for systems people own.
- **RFID research tools** can read an LF credential in a second and emulate it.
- **Reading at short range** is enough: an LF card has no way to refuse a reader.

Two further weaknesses show up in assessments:

- **Sequential numbering.** Cards are usually issued in sequential batches with one facility code, so a single card reveals the likely range of every other card on the site.
- **Facility-code-only checks.** Some badly configured systems check only the facility code, so any card with the right facility code opens the door.

## Reading your own credentials

To understand a system you're authorised to assess, start with a credential you own or have been issued for testing:

| Step | What you learn |
| --- | --- |
| Identify the band (LF, HF or both: many cards carry two chips) | Which technologies the readers might accept |
| Identify the family and format with an RFID research tool or a phone app (HF only) | Whether it's ID-only |
| Record the raw data and the decoded facility code and number | What the reader sends to the controller |
| Compare with what the access control software shows for that card | How the system maps the number |

Dual-technology cards (an LF chip and an HF chip in one card) are common during migrations. A building that issues DESFire cards may still accept their LF half at the doors that haven't been upgraded, which is a finding worth checking.

## What to recommend

| Situation | Recommendation |
| --- | --- |
| LF ID-only cards in use | Plan a migration to HF cards with standard cryptography (see [MIFARE and DESFire](lesson:rfid-and-access-control/mifare-and-desfire)); prioritise high-value doors |
| Migration under way | Disable LF reading on readers that have been upgraded; issue cards without an LF chip once the old readers are gone |
| Migration not possible yet | Add a second factor (a PIN at the reader) on sensitive doors; monitor for unusual use patterns |
| Facility-code-only checks | Enrol individual card numbers |
| Card numbers printed on cards | Stop printing the full number |

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Treating a longer format as more secure | Overrating the system | Format size adds no secret |
| Recording only the decimal number the software shows | Can't reproduce or compare results | Record raw hex and the decoded fields |
| Assuming an HF card has no LF chip | Missing the weaker half | Check both bands |
| Testing someone else's badge | Breaking the law | Only credentials you own or are issued for testing |

## Going further

- **HID's "Understanding Card Data Formats"** white paper explains Wiegand formats and their fields.
- **EM Microelectronic's EM4100 datasheet** gives the frame structure and timing.
- **The Proxmark3 and RRG community wiki** documents LF families and their modulation.
- Glossary: [RFID](term:rfid), [replay attack](term:replay-attack).

## Recap

- Most 125 kHz access credentials transmit a fixed number with no challenge and no secret.
- EM4100 sends 64 bits: nine 1s, ten rows of 4 data bits with parity, column parity and a stop bit, carrying 40 data bits.
- HID Prox carries a Wiegand format; H10301 is parity, an 8-bit facility code, a 16-bit card number and parity. Larger formats add bits, not secrets.
- Writable emulator chips and research tools reproduce ID-only credentials exactly, so the number is the credential.
- Sequential numbering, facility-code-only checks and dual-technology cards are common findings.
- Recommend migrating to HF cards with standard cryptography, disabling LF where possible, and a PIN on sensitive doors in the meantime.
