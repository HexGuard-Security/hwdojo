---
title: Bluetooth Low Energy
summary: How BLE devices advertise, connect and expose data as services and characteristics, how pairing works, and the mistakes that let anyone nearby control a device.
minutes: 9
status: draft
---
## The phone's way into a device

Fitness bands, smart locks, light bulbs, medical sensors and countless gadgets use **Bluetooth Low Energy (BLE)** to talk to a phone app. It's designed for small amounts of data at very low power, on the 2.4 GHz band, hopping between 40 channels.

## Advertising and connecting

A BLE device that wants to be found **advertises**: it broadcasts short packets on three dedicated channels, a few times a second. An advertisement carries its address and often a name, a manufacturer ID and some data. Anyone nearby can see these with a phone app or a laptop; no pairing is needed.

A phone that wants more **connects**. After that, the two hop together across the data channels.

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

Many devices don't pair at all: their characteristics are open to anyone who connects.

## The mistakes that matter

- **Writable characteristics without pairing.** If the lock's Command characteristic accepts writes from any connection, anyone in range can send the open command.
- **Security in the app, not the device.** The app checks a PIN, then sends a fixed "unlock" value. Anyone who sees that value, by sniffing or by reading the app, can send it themselves.
- **Static or predictable commands** that can be replayed.
- **Secrets in the app.** Phone apps are easy to unpack; keys and command formats are often in them.
- **Over-the-air update characteristics** that accept unsigned firmware.

## Tools

A phone app that lists GATT services is the first tool. A BLE sniffer (a cheap development board with sniffer firmware) captures the traffic between a phone and the device. Unpacking the vendor's phone app often explains the commands faster than either.

## Recap

- BLE devices advertise publicly, then connect and hop channels with a phone.
- Data lives in services and characteristics with read, write and notify permissions, reachable with generic tools.
- Pairing protects only when it uses passkey or numeric comparison; many devices use Just Works or nothing.
- Look for writable characteristics without pairing, checks done only in the app, replayable commands, secrets in the app and unsigned updates.
