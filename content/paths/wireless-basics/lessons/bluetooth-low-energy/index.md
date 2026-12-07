---
title: Bluetooth Low Energy
summary: How BLE devices advertise, connect and expose data as services and characteristics, how pairing works, and the mistakes that let anyone nearby control a device.
minutes: 16
status: draft
---
## The phone's way into a device

Fitness bands, smart locks, light bulbs, medical sensors and countless gadgets use **Bluetooth Low Energy (BLE)** to talk to a phone app. It's designed for small amounts of data at very low power, on the 2.4 GHz band, hopping between 40 channels.

## The layers

| Layer | Job | What you see in a capture |
| --- | --- | --- |
| Physical | 2.4 GHz, 40 channels of 2 MHz, GFSK | Channels 37, 38, 39 for advertising; 0–36 for data |
| Link layer | Advertising, connecting, channel hopping, encryption (AES-CCM) | Advertising packets, CONNECT_IND, encrypted data PDUs |
| L2CAP | Splits and routes data | Channel IDs |
| ATT / GATT | Reading and writing attributes | Read, Write, Notify requests with handles and values |
| SMP | Pairing and key distribution | Pairing Request and Response, key exchange |

## Advertising and connecting

A BLE device that wants to be found **advertises**: it broadcasts short packets on three dedicated channels, a few times a second. An advertisement carries its address and often a name, a manufacturer ID and some data. Anyone nearby can see these with a phone app or a laptop; no pairing is needed.

A phone that wants more **connects**. After that, the two hop together across the data channels.

Devices identify themselves with one of several **address types**:

| Address type | Behaviour | Privacy |
| --- | --- | --- |
| Public | A fixed, registered address, like a MAC | Trackable |
| Random static | Fixed until power cycle or factory reset | Trackable while it lasts |
| Resolvable private | Changes every few minutes; bonded peers can resolve it with a shared key (IRK) | Hard to track |
| Non-resolvable private | Changes; nobody can resolve it | Hard to track |

A fitness band that advertises with a fixed address and its owner's name lets anyone with a phone follow it around: a privacy finding, even with no security bug.

## Services and characteristics

A connected BLE device presents its data through the **GATT**: a list of **services**, each holding **characteristics**. A characteristic is a small value with an ID (a UUID) and permissions: read, write, notify. For example:

```
Service 0x180F  Battery
  Characteristic 0x2A19  Battery level  (read, notify)  → 0x5A = 90%
Service a3c8…  Vendor lock control
  Characteristic a3c9…  Command  (write)
  Characteristic a3ca…  Status   (read, notify)
```

Standard services use short, well-known IDs. Vendors define their own with long random UUIDs. Tools on a phone or laptop can list every service and characteristic and read or write them directly, without the vendor's app.

## Pairing and bonding

**Pairing** sets up encryption keys between the phone and the device; **bonding** stores them for next time. How safe it is depends on the method:

- **Just Works:** no user involvement, no protection against someone in the middle. Common on devices with no screen or buttons.
- **Passkey entry** and **numeric comparison:** a six-digit number entered or confirmed by the user, which protects against interception.
- **Legacy pairing** in old BLE versions can be cracked by anyone who captures the pairing exchange.
- **Out of band (OOB):** keys exchanged through another channel, such as NFC.

|  | Legacy pairing (BLE 4.0–4.1) | LE Secure Connections (BLE 4.2+) |
| --- | --- | --- |
| Key exchange | A short temporary key from the PIN (or zero for Just Works) | Elliptic-curve Diffie–Hellman (P-256) |
| Passive capture of pairing | Reveals the keys (a 6-digit PIN is trivially brute-forced) | Doesn't reveal the keys |
| Man in the middle | Possible with Just Works | Prevented by numeric comparison, passkey or OOB |

Check which one a device uses: a capture of the pairing exchange shows the Secure Connections flag in the Pairing Request.

Many devices don't pair at all: their characteristics are open to anyone who connects.

## The mistakes that matter

- **Writable characteristics without pairing.** If the lock's Command characteristic accepts writes from any connection, anyone in range can send the open command.
- **Security in the app, not the device.** The app checks a PIN, then sends a fixed "unlock" value. Anyone who sees that value, by sniffing or by reading the app, can send it themselves.
- **Static or predictable commands** that can be replayed.
- **Secrets in the app.** Phone apps are easy to unpack; keys and command formats are often in them.
- **Over-the-air update characteristics** that accept unsigned firmware.

## Tools

| Tool | Use |
| --- | --- |
| nRF Connect (phone app), LightBlue | Scan, connect, list services, read and write characteristics |
| `bluetoothctl`, `btmgmt` (Linux) | The same from a laptop |
| Bleak, `bluepy` (Python) | Scripting reads, writes and notifications |
| nRF Sniffer (firmware for a cheap Nordic board) with Wireshark | Capturing advertising, connections and pairing |
| Ubertooth One | An older open-source BLE capture tool |
| Android's HCI snoop log | Capturing everything the vendor's app sends, from the phone itself |

The **HCI snoop log** deserves a mention: enable it in Android's developer options, use the vendor app with your device, and the log contains every BLE packet the phone sent and received, ready for Wireshark. It's often the quickest way to learn a device's commands.

A phone app that lists GATT services is the first tool. A BLE sniffer (a cheap development board with sniffer firmware) captures the traffic between a phone and the device. Unpacking the vendor's phone app often explains the commands faster than either.

## A worked example

A smart bulb you own, from a laptop:

```
$ bluetoothctl
[bluetooth]# scan on
[NEW] Device C4:BE:84:12:34:56 BULB-3456
[bluetooth]# connect C4:BE:84:12:34:56
[BULB-3456]# menu gatt
[BULB-3456]# list-attributes
Primary Service  0000180a-…  Device Information
  Characteristic 00002a26-…  Firmware Revision String  (read)
Primary Service  0000fff0-…  Vendor specific
  Characteristic 0000fff1-…  (write without response)
  Characteristic 0000fff2-…  (notify)
```

No pairing was needed to connect or to list the services. With the Android HCI snoop log captured while turning the bulb red in the vendor app, Wireshark shows a write to `fff1` of `56 ff 00 00 00 f0 aa`. Writing those bytes from the laptop turns it red too: the bulb accepts commands from anyone in range, with no pairing and a fixed command format. For a bulb that may be an accepted design choice; for a lock, it's the most serious finding there is.

## What good looks like

- **LE Secure Connections** with numeric comparison or passkey, not Just Works, wherever the device has any input or output.
- **Sensitive characteristics** require an encrypted, authenticated link (the GATT permission system supports this).
- **Commands include freshness** (a counter or a challenge from the device), so a recorded write can't be replayed.
- **Resolvable private addresses** for wearables and anything carried by a person.
- **Signed firmware updates** over the air.

## Going further

- Capture your own device's traffic with the HCI snoop log and decode its commands in Wireshark.
- Read the Bluetooth Core Specification's overview of the Security Manager for the pairing details.

## Recap

- BLE devices advertise publicly, then connect and hop channels with a phone.
- Data lives in services and characteristics with read, write and notify permissions, reachable with generic tools.
- Pairing protects only when it uses passkey or numeric comparison; many devices use Just Works or nothing.
- Look for writable characteristics without pairing, checks done only in the app, replayable commands, secrets in the app and unsigned updates.
- LE Secure Connections resists passive capture; legacy pairing doesn't. Fixed addresses make devices trackable.
- Android's HCI snoop log captures exactly what the vendor app sends, often the fastest way to learn a device's commands.
