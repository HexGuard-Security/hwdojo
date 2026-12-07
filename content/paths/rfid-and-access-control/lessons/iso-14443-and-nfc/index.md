---
title: ISO 14443 and NFC
summary: How a reader finds and selects one card among several, what ATQA, SAK and UID tell you, the commands of NFC Type 2 tags, APDUs on smarter cards, the NDEF format phones read, and how phones act as both reader and card.
minutes: 25
status: draft
---
## The protocol under every tap

Almost every 13.56 MHz card you'll meet (MIFARE, NTAG, DESFire, payment cards, passports, transport cards) speaks **ISO/IEC 14443**. It has four parts: physical characteristics (-1), the radio interface you met in [How tags and readers talk](lesson:rfid-and-access-control/how-tags-talk) (-2), how a reader finds and selects one card (-3), and a transport protocol for smarter cards (-4). NFC phones build on the same layers. Knowing them lets you read a capture, identify a card from its first few bytes, and understand what an app or reader is really doing.

## Finding and selecting a card (14443-3)

Several cards may be in the field at once, so the reader runs an **anticollision** loop to pick one by its UID:

::figure[The start of a session with a 7-byte-UID NFC tag: the reader wakes it, collects its UID in two cascade levels, selects it, and reads four pages.]{src="./anticollision.svg" alt="A sequence diagram between a reader and a card with a 7-byte UID. Reader: REQA 26, anyone there, a 7-bit short frame. Card: ATQA 44 00, my UID is 7 bytes. Reader: ANTICOLL CL1 93 20, send the first part of your UID. Card: 88 04 A2 3B plus BCC, cascade tag 88 means more to come. Reader: SELECT CL1 93 70, select that part. Card: SAK 04, UID not complete. Reader: ANTICOLL CL2 95 20, send the rest. Card: 1A 7C 61 80 plus BCC, the last four UID bytes. Reader: SELECT CL2 95 70, select it. Card: SAK 00, selected, a Type 2 tag without ISO 14443-4. Reader: READ 30 04, read from page 4. Card: 16 bytes plus CRC, pages 4 to 7 of user data."}

| Command | Bytes | Meaning |
| --- | --- | --- |
| REQA | `26` (7 bits) | Wake idle cards |
| WUPA | `52` (7 bits) | Wake idle and halted cards |
| ATQA (answer) | 2 bytes | UID size and anticollision support |
| ANTICOLLISION | `93 20` (level 1), `95 20` (2), `97 20` (3) | Ask for the UID at this cascade level |
| SELECT | `93 70` + 4 UID bytes + BCC + CRC | Select the card with that UID part |
| SAK (answer) | 1 byte | Whether the UID is complete, and what the card supports |
| HLTA | `50 00` + CRC | Put the card to sleep |

UIDs are 4, 7 or 10 bytes, collected 4 bytes per cascade level (the value `88`, the **cascade tag**, means more levels follow). **BCC** is the XOR of the four bytes, a simple check.

### What the first bytes tell you

ATQA and SAK together usually identify the card family before any other command:

| ATQA | SAK | Usually |
| --- | --- | --- |
| 00 04 | 08 | MIFARE Classic 1K (4-byte UID) |
| 00 02 | 18 | MIFARE Classic 4K |
| 00 44 | 00 | MIFARE Ultralight or NTAG21x (7-byte UID) |
| 03 44 | 20 | MIFARE DESFire (ISO 14443-4) |
| 00 04 or 00 44 | 20 | Other ISO 14443-4 cards: payment, ID, JavaCard |
| 00 44 | 08 or 18 | MIFARE Plus in a Classic-compatible mode, or a 7-byte-UID Classic |

**SAK bit 6 (0x20)** means the card supports ISO 14443-4, so it understands APDUs. Identification tools refine the guess with a **GET_VERSION** command on NTAG and Ultralight, or GET_VERSION and other family commands on DESFire.

### UIDs aren't identities

The UID is fixed at manufacture on most cards and readable by anyone. Two things to remember:

- **UIDs are not secrets.** A system that grants access on the UID alone is no stronger than an LF ID card.
- **Some cards use random UIDs.** A 4-byte UID starting with `08` is a random ID generated for each session; payment cards, passports and phones in card-emulation mode often use them, for privacy.

## NFC Type 2 tags: Ultralight and NTAG

The simplest 13.56 MHz tags, used for stickers, posters, tickets and consumables, have memory organised in **4-byte pages** and a short command set:

| Command | Code | What it does |
| --- | --- | --- |
| READ | `30` + page | Return 16 bytes (four pages) from that page on |
| WRITE | `A2` + page + 4 bytes | Write one page |
| GET_VERSION | `60` | Product, vendor and memory size |
| READ_SIG | `3C 00` | NXP's 32-byte originality signature over the UID |
| PWD_AUTH | `1B` + 4 bytes | Authenticate with the 32-bit password (NTAG21x) |
| FAST_READ | `3A` + start + end | Read a range of pages |

An **NTAG213**'s 45 pages are laid out like this:

| Pages | Content |
| --- | --- |
| 0–2 | UID, check bytes, and static lock bits |
| 3 | Capability container: `E1 10 12 00` (NDEF, version 1.0, 144 bytes, read and write allowed) |
| 4–39 | User memory: 144 bytes, usually NDEF |
| 40 | Dynamic lock bits |
| 41–42 | Configuration: where password protection starts, whether it protects reads too, a failed-attempt limit |
| 43 | Password (32 bits; reads back as zeros) |
| 44 | PACK, the 16-bit acknowledgement returned after a correct password |

**Lock bits** make pages permanently read-only; there's no unlocking them. The **password** is only 32 bits and is sent in the clear, so it stops casual rewriting but not anyone who can capture a legitimate write. The **originality signature** proves the chip is a genuine NXP part, not that the data on it is genuine.

## Smarter cards: ISO 14443-4 and APDUs

Cards with SAK bit 6 set run a transport layer after selection. The reader sends **RATS** (`E0` + parameters); the card answers with an **ATS** (its capabilities and sometimes a hint about the product). After that, commands are **APDUs**, the format smart cards have used since the 1980s (ISO/IEC 7816-4):

```text
command:  CLA INS P1 P2 [Lc data] [Le]
example:  00  A4  04 00  07 D2760000850101  00     SELECT the NFC Type 4 NDEF application
response: [data] SW1 SW2
example:  90 00                                    success
          6A 82                                    file or application not found
```

DESFire, payment cards, passports and JavaCard applets all work this way. Each card hosts **applications**, selected by an **AID** (application identifier), each with its own files and keys. The exchange of APDUs on a secure card is usually protected by session keys after mutual authentication, which is why captured traffic from a DESFire EV2 or EV3 card is mostly ciphertext.

## NDEF: what phones read

**NDEF** (NFC Data Exchange Format) is how a tag tells a phone "open this URL" or "join this Wi-Fi network". On a Type 2 tag, it sits in user memory wrapped in a **TLV** (type, length, value).

**Worked example**: a tag holding the URL `https://hwdojo.com`:

```text
03 0F                         TLV: NDEF message, 15 bytes
   D1                         record header: first and last record, short record, well-known type
   01                         type length: 1
   0B                         payload length: 11
   55                         type: "U" (URI)
   04                         URI prefix code 04 = "https://"
   68 77 64 6F 6A 6F 2E 63 6F 6D   "hwdojo.com"
FE                            terminator TLV
```

| NDEF record type | Type | Typical use |
| --- | --- | --- |
| URI | `U` | Links, phone numbers (`tel:`), email (`mailto:`) |
| Text | `T` | Plain text with a language code |
| Smart Poster | `Sp` | A URI with a title and an action |
| MIME | e.g. `application/vnd.wfa.wsc` | Wi-Fi credentials (the Wi-Fi Simple Configuration record), vCards |
| Android Application Record | `android.com:pkg` | Open a specific app |

A tag that configures a device's Wi-Fi carries the network's password in a MIME record in plain text. If it isn't locked, anyone can rewrite it to point the device at another network.

## NFC Forum tag types

| Type | Based on | Examples |
| --- | --- | --- |
| Type 1 | ISO 14443 A, Innovision Topaz | Rare now |
| Type 2 | ISO 14443 A, simple page memory | NTAG21x, MIFARE Ultralight |
| Type 3 | FeliCa | Sony FeliCa Lite |
| Type 4 | ISO 14443-4 with APDUs | DESFire, NTAG 424 DNA, JavaCard |
| Type 5 | ISO 15693 | ICODE, ST25TV |

## Phones as readers and as cards

| Mode | What the phone does | Used for |
| --- | --- | --- |
| **Reader/writer** | Acts as a reader: reads NDEF, sends raw commands from apps | Tag apps, transit balance checks, ID-document apps |
| **Card emulation** | Appears to a reader as an ISO 14443-4 card, answering APDUs for registered AIDs, from an app (host card emulation) or a secure element | Mobile payments, mobile access credentials, transit |
| **Peer-to-peer** | Two NFC devices exchange data | Mostly retired |

Card emulation is how mobile access credentials work: the phone answers a reader's SELECT for the access application's AID, then authenticates with keys held in its secure element or in the app. It's also why a phone can't simply impersonate an arbitrary card: emulation works at the APDU level, not at the raw level of UIDs and proprietary ciphers.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Identifying a card by its looks or label | Wrong family | Read ATQA, SAK and GET_VERSION |
| Treating the UID as a secret | Overrating UID-based systems | UIDs are public; some are random |
| Relying on an NTAG password for security | Overrating protection | It's 32 bits, sent in clear |
| Forgetting lock bits are permanent | A useless tag after testing | Never lock test tags you want to reuse |

## Going further

- **ISO/IEC 14443-3 and -4** and **ISO/IEC 7816-4** (APDUs).
- **NXP's NTAG213/215/216 datasheet** and **AN10833** (MIFARE type identification).
- **The NFC Forum's NDEF and Type 2 Tag specifications**.
- Phone apps such as NXP TagInfo show ATQA, SAK, memory maps and NDEF for your own tags.

## Recap

- ISO 14443-3 anticollision wakes cards (REQA/WUPA), collects the UID by cascade level (93, 95, 97), and selects one; ATQA and SAK identify the family.
- UIDs are 4, 7 or 10 bytes, public, and sometimes random (4 bytes starting 08).
- Type 2 tags (Ultralight, NTAG) have 4-byte pages, READ 30 and WRITE A2, permanent lock bits, a 32-bit password and an originality signature.
- Smarter cards (SAK 0x20) use ISO 14443-4 and APDUs with applications selected by AID.
- NDEF records in a TLV tell phones what to do; unlocked tags can be rewritten.
- Phones read tags, and emulate cards at the APDU level for payments and mobile access.
