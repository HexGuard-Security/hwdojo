---
title: How tags and readers talk
summary: Inductive coupling and why range is short, the LF, HF and UHF bands and their standards, how readers send data with field gaps and tags answer with load modulation, the encodings you'll see in captures, and what sets read range.
minutes: 20
status: draft
---
## A radio link without a radio

A contactless card has no battery and no transmitter. It's a coil of wire and a chip the size of a grain of sand. Everything it does, it does with energy borrowed from the reader. Understanding how that works explains most of the practical questions: why range is a few centimetres, why one reader can't read another frequency's cards, why metal and phone cases cause trouble, and why "reading from across the room" is much harder than films suggest.

::figure[A reader powers a tag through a shared magnetic field. It sends commands as short gaps in its carrier; the tag answers by switching a load, which the reader senses as a small change in its own antenna.]{src="./coupling.svg" alt="A reader on the left drives its antenna coil at 125 kHz or 13.56 MHz and senses tiny changes in the antenna's load. Dashed field lines carry power and data a few centimetres to a tag coil and chip on the right, which rectifies the field for power and answers by switching a load. Below, reader-to-tag traffic is shown as a carrier with short gaps (amplitude modulation); tag-to-reader traffic as a carrier whose amplitude alternates slightly (load modulation). A note explains that the tag's answer appears as a small change in the reader's antenna voltage, often on an 847 kHz subcarrier at 13.56 MHz."}

## Inductive coupling

At 125 kHz and 13.56 MHz, the reader's antenna and the tag's antenna are two coils. The reader drives an alternating current through its coil; the resulting magnetic field passes through the tag's coil and induces a voltage. The tag rectifies it into a few volts of DC, which is enough to run its chip.

The tag talks back by **load modulation**: it switches a resistor or capacitor across its coil, taking a little more energy from the field. The reader sees that as a tiny change, often less than 1%, in its own antenna's voltage. That's the core asymmetry of RFID: the reader shouts, and the tag answers by whispering through the reader's own signal.

The field's strength falls off very steeply with distance (roughly with the cube of distance in the near field), so both power and the tag's answer vanish fast. That's why typical ranges are:

| Band | Frequency | Coupling | Typical range | Common uses |
| --- | --- | --- | --- | --- |
| **LF** | 125–134 kHz | Inductive | 1–10 cm | Older access cards and fobs, animal tags, car immobilisers |
| **HF** | 13.56 MHz | Inductive | 1–10 cm (ISO 14443); up to ~1 m (ISO 15693 with large antennas) | Modern access cards, transport, payment, NFC phones, library tags |
| **UHF** | 860–960 MHz | Radiative (backscatter) | 1–10 m | Supply chain and retail (EPC Gen2), vehicle tolls, race timing |
| **Microwave** | 2.45 GHz, 5.8 GHz | Radiative | Metres | Some tolling and active tags |

UHF tags are different: they reflect the reader's radio wave (**backscatter**) rather than coupling magnetically, so they reach metres. This Path concentrates on LF and HF, which is what access control and NFC use.

## Standards by band

| Band | Standard | What it defines | Examples |
| --- | --- | --- | --- |
| LF | ISO 11784/11785 | Animal identification | Pet and livestock microchips |
| LF | Proprietary | Most access credentials | EM4100/EM4102, HID Prox, Indala, AWID, Pyramid |
| HF | **ISO/IEC 14443 A and B** | Proximity cards: RF, anticollision and a transport protocol | MIFARE, DESFire, NTAG, passports, payment cards |
| HF | ISO/IEC 15693 | Vicinity cards, longer range, slower | NXP ICODE, library and ski tags |
| HF | JIS X 6319-4 (FeliCa) | Sony's protocol | Transport and payment in Japan and parts of Asia |
| HF | ISO/IEC 18092 (NFCIP-1) and NFC Forum specs | Phone-to-phone and phone-to-tag | NFC Forum Types 1–5, NDEF |
| UHF | ISO 18000-63 / EPC Gen2 | Long-range item tags | Retail, logistics |

**NFC** is not a separate radio: it's 13.56 MHz with rules that let phones act as readers, as cards, or talk to each other, built on ISO 14443 and FeliCa.

## How the bits are sent

The reader and the tag use different modulation and encoding in each direction. You'll see these names in datasheets and in captures from SDRs and RFID tools.

| Link | Direction | Modulation | Encoding | Rate |
| --- | --- | --- | --- | --- |
| EM4100 (LF) | Tag → reader | ASK (load on/off) | Manchester | 64 bits at RF/64 (≈ 2 kbit/s) |
| HID Prox (LF) | Tag → reader | FSK (two subcarrier frequencies) | Proprietary framing | ≈ 2 kbit/s |
| Indala (LF) | Tag → reader | PSK | Proprietary | ≈ 2 kbit/s |
| ISO 14443 A (HF) | Reader → tag | 100% ASK: short pauses | Modified Miller | 106 kbit/s |
| ISO 14443 A (HF) | Tag → reader | Load modulation on an 847 kHz subcarrier | Manchester | 106 kbit/s |
| ISO 14443 B (HF) | Reader → tag | 10% ASK | NRZ | 106 kbit/s |
| ISO 14443 B (HF) | Tag → reader | BPSK on an 847 kHz subcarrier | NRZ | 106 kbit/s |

Faster ISO 14443 rates (212, 424 and 848 kbit/s) exist; cards and readers agree on them after the first exchange.

Two things follow from the table. First, at 13.56 MHz the reader's **100% ASK pauses** are short gaps in the field, so a 14443 A card must survive on stored energy during each one. Second, the tag's answer sits on a **subcarrier** at 13.56 MHz ÷ 16 = 847.5 kHz, which shows up as two sidebands in an SDR's spectrum view, the easiest way to tell a card is answering.

## What sets the range

| Factor | Effect |
| --- | --- |
| **Antenna size** | A bigger reader coil reaches further, but only up to a point: the tag still needs enough field strength |
| **Reader power** | More power extends range slowly, because field strength falls so steeply |
| **Tag coil and tuning** | A card's large coil reads further than a small key fob's or sticker's |
| **Orientation** | A tag edge-on to the reader's field picks up very little |
| **Metal nearby** | Absorbs and detunes the field; tags on metal need a ferrite layer |
| **Other cards** | Two cards in one wallet detune each other, and readers must pick one |

Reading a card from further away than its system intends ("long-range skimming") needs large antennas, high power and good receivers, and works over tens of centimetres at best for HF cards. Eavesdropping on a legitimate reader-card exchange is easier: the reader's strong signal can be received at metres, and the card's answer at somewhat less. That's one reason modern cards encrypt their traffic.

## Seeing it for yourself

| Tool | What it shows |
| --- | --- |
| An SDR at 13.56 MHz (with an HF upconverter or direct-sampling SDR) and a loop antenna | The carrier, the reader's pauses and the card's subcarrier sidebands |
| An oscilloscope with a small pickup loop | The field, its gaps and load modulation in the time domain |
| A field-detector card (an LED that lights in a field) | Whether a reader is active, and at which frequency |
| A multi-band RFID research tool | Decoded frames in both directions, with timing |

Look at the readers and cards you own: a building badge, a transport card, a hotel key. Identifying the band and standard is always the first step in understanding a system.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Trying an HF reader on an LF card | Nothing reads | Identify the band first: field detectors or a dual-band tool |
| Assuming "RFID" means one technology | Wrong tools and wrong expectations | Name the band and the standard |
| Expecting long range from HF cards | Disappointment, or overestimating a risk | Range is centimetres; eavesdropping on an active exchange is the bigger issue |
| Testing on a metal desk | Poor or no reads | Test away from metal |

## Going further

- **Klaus Finkenzeller, "RFID Handbook"**: the standard reference on RFID physics and protocols.
- **ISO/IEC 14443-2** for the HF air interface in detail.
- **NXP application notes** on antenna design for 13.56 MHz readers.
- Glossary: [RFID](term:rfid), [NFC](term:nfc), [SDR](term:sdr).

## Recap

- LF and HF tags are powered by the reader's magnetic field through inductive coupling, which is why range is a few centimetres.
- The reader sends with gaps in its carrier; the tag answers by load modulation, often on an 847 kHz subcarrier at 13.56 MHz.
- LF access credentials are mostly proprietary ID formats; HF uses ISO 14443 (proximity), ISO 15693 (vicinity) and FeliCa; NFC is built on them.
- Each link has its own modulation and encoding: Manchester for EM4100, FSK for HID Prox, Modified Miller and Manchester for ISO 14443 A.
- Range depends on antennas, tuning, orientation and metal; eavesdropping on a live exchange reaches further than powering a card.
