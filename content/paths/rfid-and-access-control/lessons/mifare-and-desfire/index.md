---
title: MIFARE and DESFire
summary: "The security models of the 13.56 MHz card families you'll meet most, from MIFARE Classic's sectors and broken Crypto1 cipher to Ultralight C, NTAG 424 DNA, MIFARE Plus and DESFire's applications, files and AES keys, plus the two things that matter more than the card: key diversification and what the reader checks."
minutes: 25
status: draft
---
## One brand, very different security

"MIFARE" is NXP's brand for a family of 13.56 MHz cards that spans 30 years and the whole range of security, from a card whose cipher was broken in 2008 to cards with AES and protections against relay and side-channel attacks. When someone says their building uses "MIFARE cards," the useful follow-up is: which one, configured how, and what does the reader check?

| Family | Cryptography | Key size | Status | Typical use |
| --- | --- | --- | --- | --- |
| **MIFARE Classic** (1K, 4K, Mini, EV1) | Crypto1 (proprietary) | 48 bits | **Broken**: keys recoverable | Older access, transit, hotels, loyalty |
| **MIFARE Ultralight / EV1** | None / 32-bit password | 32 bits | No real protection | Tickets, stickers |
| **MIFARE Ultralight C** | 3DES mutual authentication | 112 bits | Sound for low-value use | Limited-use tickets |
| **NTAG 424 DNA** | AES-128, SUN messages | 128 bits | Strong | Anti-counterfeiting, authenticated tags |
| **MIFARE Plus** (S, X, EV1, EV2) | Crypto1 in SL1; AES in SL3 | 48 or 128 bits | Strong **only in SL3** | Migration path from Classic |
| **MIFARE DESFire** (original, MF3ICD40) | 3DES | 112 bits | Broken by side-channel research (2011) | Old deployments |
| **MIFARE DESFire EV1** | DES, 3DES, AES-128 | Up to 128 bits | Sound with AES | Access, transit |
| **MIFARE DESFire EV2, EV3** | AES-128, transaction MACs, proximity check | 128 bits | Strong | Modern access and transit |

The rest of this Lesson explains why each one sits where it does.

## MIFARE Classic

::figure[MIFARE Classic 1K memory: 16 sectors of four 16-byte blocks. Block 0 holds the manufacturer's data; the last block of every sector is its trailer, with two keys and the access bits.]{src="./classic-1k.svg" alt="A memory map. Sector 0 has block 0 (UID, BCC, SAK, ATQA and maker data), blocks 1 and 2 (data) and block 3 (sector trailer). Sector 1 has blocks 4, 5 and 6 (data) and block 7 (sector trailer). Sectors 2 to 15 are the same. Every sector trailer holds Key A (6 bytes), access bits (4 bytes) and Key B (6 bytes); the access bits say which key can read or write each block. The factory default for both keys is FF FF FF FF FF FF, and the default access bits are FF 07 80 69. Each sector is protected by its own two 48-bit keys and the proprietary Crypto1 cipher, both of which published research has shown can be recovered with a reader and minutes of work."}

| Part | Details |
| --- | --- |
| Memory | 1K: 16 sectors × 4 blocks × 16 bytes. 4K: 32 sectors of 4 blocks plus 8 sectors of 16 blocks |
| Block 0 | UID, BCC, SAK, ATQA and manufacturer data; read-only on genuine cards |
| Sector trailer | Key A, access bits and a spare byte, Key B |
| Authentication | Per sector, with Key A or Key B, using a three-pass challenge-response and the Crypto1 stream cipher |
| Value blocks | A 4-byte value stored three times (once inverted) with increment and decrement commands: used for balances and counters |

### Why it's considered broken

Researchers reverse-engineered Crypto1 from the chip's silicon and its radio traffic in 2007 and 2008, and a series of published attacks followed. In summary:

- **The keys are short**: 48 bits.
- **The card's random number generator was weak** on original cards, making its challenges predictable.
- **Protocol details leak information** about the keystream, so knowing one sector's key helps recover others ("nested" attacks).
- **Even without any known key**, flaws in how cards respond to failed authentications let attackers recover one ("darkside" attacks).
- **"Hardened" Classic EV1 cards** fixed the random number generator, but later attacks ("hardnested") still recover keys, and research published in 2024 found a hardware backdoor key in some widely sold compatible chips.

Open-source research tools implement these attacks. The practical conclusion: **treat any MIFARE Classic deployment as if its keys are known**, whatever they've been changed to. Data on the card can be read and rewritten by anyone with brief access to a card.

### Default keys

Many deployments never change the factory keys (`FF FF FF FF FF FF`) or use well-known keys from published lists. Checking a card you're authorised to test against a default-key list is the first test in any Classic assessment, and frequently the last one needed.

## "Magic" cards

Genuine MIFARE cards have a read-only block 0, so their UID can't be changed. "Magic" cards are compatible chips that allow it:

| Generation | How block 0 is changed |
| --- | --- |
| Gen1a ("UID changeable") | Special backdoor commands outside the MIFARE protocol |
| Gen2 / CUID | An ordinary write to block 0 |
| Gen3, Gen4 and newer | Configurable: UID, SAK, ATQA, even which card type they emulate |

Magic cards make **any system that trusts the UID**, or the whole contents of a Classic card, accept a copy. Some readers try to detect them by sending the Gen1a backdoor command; newer generations are designed not to respond, so detection isn't a substitute for real authentication.

## Ultralight C and NTAG 424 DNA

**Ultralight C** adds 3DES mutual authentication to the simple Type 2 page memory: the reader and card prove they know a 112-bit key before protected pages can be read or written. It's adequate for low-value tickets.

**NTAG 424 DNA** is the modern choice for authenticated tags. Each tap can produce a **SUN** (secure unique NFC) message: an NDEF URL that includes an encrypted counter and a CMAC computed with an AES key only the issuer knows. A server checks the CMAC and the counter, so a copied or replayed URL fails. It's used for product authentication, smart packaging and consumables.

## MIFARE Plus and security levels

MIFARE Plus was designed as a drop-in upgrade for Classic systems:

| Security level | Behaviour |
| --- | --- |
| **SL0** | Personalisation: the issuer loads AES keys |
| **SL1** | Behaves like MIFARE Classic, with Crypto1, so existing readers work; adds optional AES authentication |
| **SL3** | AES-128 only; Classic compatibility removed |

A site that bought MIFARE Plus cards but left them in **SL1** has Classic's weaknesses. The upgrade only counts once readers are updated and cards switched to SL3.

## DESFire

DESFire cards are ISO 14443-4 cards with a small file system and real cryptography:

| Layer | Details |
| --- | --- |
| **PICC** (the card) | A card master key controls creating and deleting applications |
| **Applications** | Up to 28, each with a 3-byte AID, up to 14 keys and up to 32 files |
| **Files** | Standard data, backup data (with commit and abort), value files, linear and cyclic record files |
| **Access rights** | Per file: which key can read, write, read-and-write, or change the rights |
| **Communication mode** | Per file: plain, MACed (integrity) or fully enciphered |
| **Options** | Random UID (EV1 and later), transaction MAC (EV2), proximity check against relay attacks (EV2), SUN messages (EV3) |

An access control credential on DESFire is typically an application with a file holding the credential number, readable only after AES authentication with a key the reader holds, with fully enciphered communication. Without that key, a copy can't be made: the card won't release the file, and a blank card can't produce the right responses.

The original DESFire (MF3ICD40) was broken through **power analysis** in 2011, which recovered its 3DES key from the chip's power consumption. EV1 and later added countermeasures. It's a good example of why [side channels](lesson:embedded-security/side-channels-and-faults) matter on small chips.

## What matters more than the card

### Key diversification

If every card in a system shares one AES key, then extracting that key once (from a single card through a side channel, from a reader's firmware, or from a leaked configuration file) compromises every card. **Key diversification** derives each card's key from a master key and the card's UID, usually with AES-CMAC as described in NXP's **AN10922**:

```text
card_key = CMAC(master_key, diversification_input(UID, AID, system identifier))
```

The reader holds only the master key, ideally inside a **SAM** (secure access module, a smart card chip in the reader) that performs the derivation and authentication without ever exposing the key. Extracting one card's key then gives you that card only.

### What the reader actually checks

The most common access control finding has nothing to do with card crypto: **readers configured to read only the card's serial number (UID or "CSN")**. Many readers ship that way because it works with any card out of the box. A site may have bought DESFire EV3 cards and still check nothing but the UID, which a magic card or a phone app can reproduce. On readers that read a random UID, the system can't even work reliably.

Always establish:

| Question | Why |
| --- | --- |
| Does the reader authenticate the card cryptographically, or read only the UID? | UID-only defeats any card's cryptography |
| Which application, key and file does it use? | Shows whether it's a proper secure credential |
| Are keys diversified per card? | Limits damage from one key leak |
| Where are the keys stored in the reader? | A SAM or secure element, rather than flash |
| Does the reader also accept older technologies? | The weakest accepted technology sets the bar |

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Treating "MIFARE" as one level of security | Wrong conclusions | Identify the exact family and mode |
| Assuming changed Classic keys protect data | Overrating the system | Classic keys are recoverable |
| Missing that MIFARE Plus runs in SL1 | Classic weaknesses on a "new" card | Check the security level |
| Judging the card, not the reader | Missing UID-only checks | Find out what the reader verifies |
| One shared key across all cards | One extraction breaks everything | Diversify keys; keep master keys in a SAM |

## Going further

- **Garcia, de Koning Gans, Muijrers, van Rossum, Verdult, Wichers Schreur and Jacobs, "Dismantling MIFARE Classic"** (ESORICS 2008), and later "Wirelessly Pickpocketing a Mifare Classic Card" (2009).
- **Oswald and Paar, "Breaking Mifare DESFire MF3ICD40"** (CHES 2011), on the power-analysis attack.
- **NXP AN10922**: symmetric key diversification. **NXP AN12196**: NTAG 424 DNA and SUN messages.
- **Quarkslab's 2024 research** on the FM11RF08S backdoor.

## Recap

- MIFARE Classic has 16 (or 40) sectors, each with Key A, Key B and access bits, protected by the 48-bit Crypto1 cipher, which is broken: assume its keys are known.
- Magic cards with a writable block 0 defeat anything that trusts a UID or a Classic card's contents.
- Ultralight C adds 3DES; NTAG 424 DNA adds AES and SUN messages for authenticated taps.
- MIFARE Plus is only strong in SL3; in SL1 it behaves like Classic.
- DESFire organises applications, files and AES keys with per-file access rights and encrypted communication; EV2 and EV3 add transaction MACs, proximity checks and SUN.
- Key diversification and what the reader checks decide real-world security more than the card family does.
