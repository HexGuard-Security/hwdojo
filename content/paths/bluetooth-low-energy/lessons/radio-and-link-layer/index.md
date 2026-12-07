---
title: The radio and the link layer
summary: BLE's 40 channels and why three are for advertising, the 1M, 2M and Coded PHYs, how connections hop, access addresses and the four kinds of device address, and what all that means for anyone trying to follow or identify a device.
minutes: 20
status: draft
---
## Why the low layers matter

You can use BLE for years through a phone app without thinking about channels or addresses. But the moment you try to sniff a connection, track (or prevent tracking of) a device, or explain why a test worked once and not again, the link layer matters. This Lesson covers what's in the air before any data is exchanged.

## Channels

BLE uses the 2.4 GHz band in **40 channels**, 2 MHz apart, from 2402 to 2480 MHz:

::figure[BLE's 40 channels. The three advertising channels (37, 38 and 39) are spread out and placed between the usual Wi-Fi channels; connections hop across the 37 data channels.]{src="./channels.svg" alt="A row of 40 bars from 2402 to 2480 MHz. Three taller bars mark advertising channels: 37 at 2402 MHz, 38 at 2426 MHz and 39 at 2480 MHz. The other 37 are data channels 0 to 36. Wi-Fi channels 1, 6 and 11 are drawn as 20 MHz wide boxes underneath; advertising channels 37, 38 and 39 sit in the gaps between them."}

| Channels | Index | Use |
| --- | --- | --- |
| **Advertising** | 37 (2402 MHz), 38 (2426 MHz), 39 (2480 MHz) | Devices announce themselves, scanners ask for more, connections start |
| **Data** | 0–36 | Connections hop across them; Bluetooth 5 also uses them for extended advertising |

The three advertising channels are spread across the band and placed in the gaps between Wi-Fi channels 1, 6 and 11, so at least one usually gets through interference. A device advertising sends the same packet on all three in quick succession.

## PHYs

| PHY | Symbol rate | Coding | Range | Introduced |
| --- | --- | --- | --- | --- |
| **LE 1M** | 1 Msym/s | None | Baseline (tens of metres) | Bluetooth 4.0; every device supports it |
| **LE 2M** | 2 Msym/s | None | Slightly less | Bluetooth 5 |
| **LE Coded** | 1 Msym/s | FEC, S=2 or S=8 (500 or 125 kbit/s) | Up to about 4× | Bluetooth 5 |

Modulation is GFSK throughout. Two practical points: an older sniffer that only does 1M will lose a connection that switches to 2M; and long-range Coded PHY devices need a sniffer that supports Coded too.

## Packets

Every link-layer packet has the same outer shape:

| Field | Size | Notes |
| --- | --- | --- |
| Preamble | 1 byte (2 on 2M) | Alternating bits for receiver sync |
| **Access address** | 4 bytes | `8E 89 BE D6` on advertising channels; a random value per connection otherwise |
| PDU | 2–257 bytes | Header (type, lengths, flags) and payload |
| CRC | 3 bytes | 24-bit CRC, initialised per connection |

The **access address** is what lets a sniffer separate one connection from another. On advertising channels it's always `0x8E89BED6`; when a connection starts, the initiator picks a random access address and a CRC seed, and sends them, along with the hopping parameters, in the **CONNECT_IND** packet.

### Advertising PDU types

| PDU | Meaning | Connectable? | Scannable? |
| --- | --- | --- | --- |
| ADV_IND | General advertising | Yes | Yes |
| ADV_DIRECT_IND | Advertising aimed at one known device | Yes (by that device) | No |
| ADV_NONCONN_IND | Broadcast only (beacons) | No | No |
| ADV_SCAN_IND | Scannable broadcast | No | Yes |
| SCAN_REQ / SCAN_RSP | A scanner asks for more data; the advertiser answers |  |  |
| CONNECT_IND | A central starts a connection |  |  |
| ADV_EXT_IND and AUX_* | Bluetooth 5 extended advertising: a pointer on 37–39 to data on a data channel | Varies | Varies |

## Connections and hopping

After CONNECT_IND, the two devices meet at regular **connection events** (every 7.5 ms to 4 s, the **connection interval**) and hop to a new data channel at each event:

| Parameter | Set in CONNECT_IND | What it means |
| --- | --- | --- |
| Access address and CRC init | Yes | Identify this connection |
| Connection interval | Yes | How often the devices meet |
| Peripheral latency | Yes | How many events the peripheral may skip to save power |
| Supervision timeout | Yes | How long without a packet before the connection is considered lost |
| Channel map | Yes | Which of the 37 data channels are in use (bad ones can be excluded) |
| Hop increment | Yes | For Channel Selection Algorithm #1: next = (last + hop) mod 37 |

Bluetooth 5 added **Channel Selection Algorithm #2**, a pseudo-random sequence derived from the access address and the event counter, which is harder to follow by guessing but just as easy if you captured CONNECT_IND.

This is why sniffing BLE connections has one rule: **catch the CONNECT_IND**. A sniffer listening on the advertising channels when the connection starts learns everything it needs to follow the hops. Join a connection later and it has to recover the parameters from traffic, which some tools can do with effort and others can't.

## Device addresses

Every BLE device has a 48-bit address, written like a MAC address. There are four kinds:

| Type | How it's made | Changes? | Identifies the device? |
| --- | --- | --- | --- |
| **Public** | IEEE-assigned, like a MAC address (first 3 bytes are the manufacturer's OUI) | Never | Yes, forever |
| **Random static** | Random, top two bits `11` | At power cycle, or never | Yes, until it changes |
| **Resolvable private (RPA)** | Generated from a secret **IRK** shared at bonding, top two bits `01`; typically rotates every 15 minutes | Often | Only to bonded devices that hold the IRK |
| **Non-resolvable private** | Random, top two bits `00` | Often | No |

Phones use resolvable private addresses, so a passive observer can't follow them from place to place, while their bonded headphones or watch still recognise them. Many IoT devices use a **public or random static address**, which makes them trackable: anyone with a scanner can tell when that particular lock, tracker or medical device is nearby. That's a privacy finding worth recording in an assessment, especially for devices people carry.

## Roles

| Role | Typically | Does |
| --- | --- | --- |
| **Peripheral** (formerly slave) | The device: lock, sensor, wearable | Advertises, accepts connections, hosts the GATT server |
| **Central** (formerly master) | The phone or gateway | Scans, initiates connections, acts as GATT client |
| **Broadcaster** | Beacons | Advertises only |
| **Observer** | Scanners, gateways | Listens only |

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Starting the sniffer after the phone connects | Can't follow the connection | Start sniffing first, then connect |
| Using a 1M-only sniffer on a 2M or Coded connection | The capture stops after the PHY update | Use a sniffer that supports the PHY |
| Assuming the address in a capture is permanent | Wrong conclusions about identity | Check the address type |
| Ignoring a public address on a wearable | A missed privacy finding | Note it; recommend RPAs |

## Going further

- **The Bluetooth Core Specification**, Volume 6 (Low Energy Controller), Parts A and B.
- **Nordic Semiconductor's DevZone** articles on BLE advertising and connection parameters.
- Glossary: [BLE](term:ble).

## Recap

- 40 channels at 2 MHz spacing; 37, 38 and 39 advertise, 0–36 carry connections.
- LE 1M, LE 2M and LE Coded PHYs trade speed for range; sniffers must support the PHY in use.
- Packets carry an access address (8E89BED6 on advertising channels, random per connection) and a 24-bit CRC.
- CONNECT_IND carries everything needed to follow a connection's hops: catch it.
- Addresses are public, random static, resolvable private or non-resolvable; fixed addresses make devices trackable.
