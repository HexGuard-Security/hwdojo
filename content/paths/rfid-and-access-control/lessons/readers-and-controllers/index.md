---
title: Readers, Wiegand and OSDP
summary: What's inside a door reader, how an access control system is wired from card to lock, the Wiegand interface and why it's unprotected, OSDP and its Secure Channel, and the controllers and software behind them.
minutes: 20
status: draft
---
## The card is only the start

When a card is presented, the decision to open the door isn't made by the card, and usually not by the reader either. The reader turns the card into a number (or a set of authenticated data), sends it down a cable to a **door controller**, which checks it against its database, logs it, and switches a relay that releases the lock. Each step is a piece of hardware or a link, and each can be the weakest one.

## How a door is wired

| Component | Where it is | What it does | What can go wrong |
| --- | --- | --- | --- |
| **Credential** | In someone's pocket | Card, fob or phone | Copyable technology ([earlier Lessons](lesson:rfid-and-access-control/low-frequency-credentials)) |
| **Reader** | On the unsecured side of the door | Reads the credential, sometimes takes a PIN | Exposed wiring, weak configuration, its own interfaces and firmware |
| **Reader cable** | Through the wall | Wiegand wires or an RS-485 pair | Readable and injectable if unprotected |
| **Door controller** | On the secure side, often in a ceiling or comms room | Decides, logs, drives the lock relay, watches door sensors | Network exposure, default credentials, old firmware |
| **Lock hardware** | The door | Electric strike, magnetic lock, motorised lock | Physical bypass; fail-safe vs fail-secure choices |
| **Door position switch and request-to-exit sensor** | Door frame, secure side | Report the door's state, allow free exit | Mis-installation |
| **Management server or cloud** | Network | Enrols cards, sets schedules, keeps logs | Software and network security |

The physical layout matters: **the reader is on the attacker's side of the door**. Whatever its cable carries can be reached by removing the reader from the wall, so the link and the reader must be designed for that.

## Inside a reader

A modern reader is an embedded device with the same anatomy as everything else in this course:

| Part | Examples | Notes |
| --- | --- | --- |
| RF front end | NXP PN512, CLRC663, PN5180; ST ST25R; LF front ends | Drives the antenna, decodes cards |
| Microcontroller | ARM Cortex-M, older 8-bit parts | Runs the reader's firmware and protocol |
| SAM slot or secure element | MIFARE SAM AV3, vendor secure elements | Holds card keys and does the cryptography |
| Keypad, LEDs, buzzer |  | User interface, sometimes driven by the controller |
| Tamper switch | A switch or optical sensor against the wall plate | Alerts when the reader is removed, if wired and monitored |
| Interface | Wiegand drivers, RS-485 transceiver | The link to the controller |
| Debug and programming pads | UART, SWD, JTAG | As on any board: see [Wired interfaces](path:wired-interfaces) |

Readers are often configured by presenting **configuration cards**, by a phone app over BLE, or over the RS-485 link. A reader that accepts configuration from any card or app, without authentication, is a finding in itself. If its keys live in flash rather than a SAM, the reader's firmware and memory become a route to the site's card keys, which is why key diversification ([MIFARE and DESFire](lesson:rfid-and-access-control/mifare-and-desfire)) matters.

## Wiegand

**Wiegand** is the interface most readers have used since the 1980s. It's two data lines, **D0** and **D1**, both pulled high (usually to 5 V), plus ground and often LED and buzzer lines back from the controller.

::figure[Wiegand signalling: each bit is a short low pulse, on D0 for a 0 and on D1 for a 1, with a millisecond or two between bits.]{src="./wiegand.svg" alt="Two waveforms, D0 and D1, both idle high at 5 V. The bits 1 0 1 1 0 0 1 are sent: each 0 is a short low pulse of about 50 microseconds on D0, and each 1 a short low pulse on D1, with about 1 to 2 milliseconds between bits. A note says Wiegand is one way, with no encryption and no supervision: anything connected to the two wires can read every card number, and the controller can't tell a reader from something else sending the same pulses."}

| Property | Value |
| --- | --- |
| Signalling | Open-collector pulses: a 0 pulls D0 low, a 1 pulls D1 low |
| Pulse width | 20–100 µs, typically about 50 µs |
| Interval between bits | About 0.2–20 ms, typically 1–2 ms |
| Frame | The card's format, such as the 26 bits of H10301, sent once per read |
| Direction | Reader to controller only (plus LED and buzzer lines back) |
| Security | None: no encryption, no integrity beyond the format's parity, no supervision |

Because it's so simple, decoding Wiegand with a logic analyzer is a good exercise on your own equipment: capture D0 on one channel and D1 on another, list which line pulsed in order, and you have the card's bits. Then decode them as in [Low-frequency credentials](lesson:rfid-and-access-control/low-frequency-credentials). The Lab [Sniff a reader's Wiegand line](lab:sniff-the-wiegand) does exactly this on the Bench.

The same simplicity is the problem. Anyone who can reach the reader's wires (by unscrewing the reader on the unsecured side) can record every card number that passes and replay one later. Small devices that sit inline on Wiegand wires and do exactly that have been publicly demonstrated at security conferences for years. And because Wiegand isn't supervised, a controller usually can't tell that a reader has been removed or replaced, unless a tamper switch is wired and monitored.

Wiegand also discards everything the card's cryptography achieved: even with a DESFire card authenticated by a SAM inside the reader, what reaches the controller is a plain number on two wires.

## OSDP

**OSDP** (Open Supervised Device Protocol), maintained by the Security Industry Association and published as IEC 60839-11-5, replaces Wiegand:

| Property | Details |
| --- | --- |
| Physical layer | RS-485, half-duplex, two wires plus ground; up to about 1,200 m |
| Topology | Multidrop: up to 126 devices on one bus, each with an address |
| Speed | 9,600–115,200 baud |
| Direction | Bidirectional: the controller polls, readers answer; the controller can drive LEDs, buzzers and text displays, and update reader firmware |
| Supervision | The controller polls continuously, so it notices a missing or replaced reader |
| Secure Channel | AES-128 encryption and MACs with session keys derived from a **secure channel base key (SCBK)** |

OSDP's protection depends entirely on configuration:

| Configuration | Effect |
| --- | --- |
| Secure Channel off | Traffic is in clear, like Wiegand but supervised |
| Secure Channel with the **default key** (SCBK-D) | The standard defines a well-known default key for initial pairing ("install mode"); a system left on it is effectively unencrypted |
| Install mode left enabled | A new device can be paired at any time, receiving a key |
| Secure Channel with a unique SCBK per reader, install mode off | Encrypted, authenticated, supervised: what good looks like |

Researchers have published several OSDP weaknesses over the years, most of them configuration and implementation issues: readers accepting unencrypted messages after a secure session was set up, weak key handling during install mode, and controllers falling back to plain mode. Checking how a site's OSDP is configured is part of any assessment.

## Controllers and software

The controller is usually a networked embedded Linux or RTOS device in a ceiling or comms room, often managed from a server or cloud service. It's assessed like any other device in [Devices and their ecosystems](path:device-ecosystems):

| Area | Look for |
| --- | --- |
| Network services | Web interfaces with default credentials, unencrypted management protocols, old firmware |
| Card database | Stored where and how; card numbers alone or with keys |
| Firmware | Update signing, debug ports on the board |
| Integrations | Building management, video, alarm systems: each a connection in |
| Logs | Whether failed reads, tamper and door-held alarms are recorded and reviewed |

## Lock hardware, briefly

Electric strikes and magnetic locks have their own design choices, most importantly **fail-safe** (unlocks on power loss, often required for fire exits) versus **fail-secure** (stays locked). These are physical security and life-safety decisions, covered in [Physical access and the supply chain](path:physical-access-and-supply-chain). An assessment notes them; changing them involves fire-safety rules as well as security.

## What good looks like

- Readers that **authenticate credentials cryptographically**, with keys in a SAM and diversified per card.
- **OSDP with Secure Channel**, unique keys per reader, install mode disabled, and supervision alarms monitored.
- **Tamper switches** wired and monitored on every reader; reader cables run inside the secure side wherever possible.
- **Controllers** on a segregated network, with changed credentials, current firmware and signed updates.
- **Logs and alarms** (forced door, door held open, tamper, repeated failures) that someone actually reviews.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Judging security by the card alone | Missing Wiegand or UID-only weaknesses | Follow the number all the way to the controller |
| Assuming OSDP means encrypted | Default-key or plain-mode deployments | Check Secure Channel and the key in use |
| Ignoring the reader's own board | Missing debug ports and stored keys | Treat the reader as an embedded device |
| Unmonitored tamper switches | Reader removal goes unnoticed | Wire and monitor them |

## Going further

- **The SIA OSDP specification** (v2.2) and its Secure Channel section.
- **HID and other vendors' Wiegand interface specifications** for pulse timings.
- Conference talks on Wiegand and OSDP security are a good survey of real-world failures; search for the protocol name and "security research".

## Recap

- A door system is credential, reader, cable, controller, lock and server; the reader sits on the unsecured side.
- Readers are embedded devices with RF front ends, microcontrollers, SAMs, tamper switches and debug pads.
- Wiegand sends the card's bits as 50 µs pulses on D0 and D1, with no encryption, integrity or supervision, so anyone on the wires can record or replay numbers.
- OSDP is RS-485, bidirectional and supervised; its Secure Channel (AES-128) protects traffic only with unique keys and install mode disabled.
- Controllers are networked devices to assess like any other; lock hardware involves life-safety rules.
