---
title: Zigbee and IEEE 802.15.4
summary: The low-power radio under Zigbee and Thread, how a Zigbee network is organised, where its keys come from, and why joining is the weak moment.
minutes: 15
status: draft
---
## The radio under the mesh

**IEEE 802.15.4** is a standard for low-power, low-data-rate radio. It defines only the bottom layers: how bits go over the air (mostly at 2.4 GHz, on 16 channels numbered 11 to 26, at 250 kbit/s) and a simple frame format with short addresses. Several protocols are built on top of it, the best known being **Zigbee** and **Thread**.

Frames are small (at most 127 bytes) and a device can sleep between them for years on a coin cell. That's the point: a door sensor that wakes, sends "open" and goes back to sleep.

## How a Zigbee network is organised

A Zigbee network has three kinds of device:

- **Coordinator:** starts the network and picks its channel and ID. Usually the hub or bridge.
- **Routers:** mains-powered devices (plugs, bulbs) that relay traffic for others.
- **End devices:** battery devices (sensors, remotes) that sleep and talk only to a parent router.

Traffic hops from router to router, so a bulb at the far end of the house still reaches the hub. Above the network layer, **clusters** describe what a device can do: On/Off, Level Control, Temperature Measurement. A command is "cluster 0x0006, command On" sent to an endpoint on a device.

## Keys

Zigbee encrypts frames with AES-128. Two keys matter:

- The **network key**, shared by every device on the network. Anyone with it can read and inject traffic.
- A **link key** between a device and the hub's **trust centre**, used to send the network key to a new device when it joins.

In many deployments the link key used during joining is a **well-known default**, published in the Zigbee specification so devices from different vendors can join each other's hubs. Newer devices can use an **install code** printed on the device, from which a unique link key is derived.

## Joining is the weak moment

When a device joins using the default link key, the hub sends it the network key encrypted with a key everyone knows. Anyone capturing that exchange can decrypt the network key, and with it every frame on the network. Attacks on Zigbee products have often come down to this: wait for (or provoke) a device to join, capture it, recover the network key.

Other recurring problems:

- **Hubs left permanently open for joining**, so any device can join.
- **Touchlink commissioning**, a feature for pairing bulbs at short range, which in some products could be abused to reset or take over bulbs from further away than intended.
- **Firmware updates over the air** that a device accepts without checking a signature.

## Listening

A cheap 802.15.4 USB stick with sniffer firmware, plus Wireshark, captures Zigbee traffic on one channel. Wireshark decrypts it if you give it the network key (or the default link key, if you captured a join). On your own network, the hub's software often shows the channel and lets you add install codes.

## Channels and the 2.4 GHz neighbourhood

802.15.4 channels 11–26 are 5 MHz apart, starting at 2405 MHz. They share the band with Wi-Fi, so coordinators usually pick a channel between busy Wi-Fi channels:

| Wi-Fi channel (20 MHz) | Overlaps 802.15.4 channels | Quieter 802.15.4 choices nearby |
| --- | --- | --- |
| 1 (2412 MHz) | 11–14 | 15 |
| 6 (2437 MHz) | 16–19 | 15, 20 |
| 11 (2462 MHz) | 21–24 | 20, 25, 26 |

When sniffing, you need the network's channel: the hub's settings usually show it, or a sniffer can scan each channel for beacons.

## The Zigbee stack

| Layer | Provides | In a capture |
| --- | --- | --- |
| IEEE 802.15.4 MAC | Frames, short addresses, PAN ID, acknowledgements | Source and destination addresses, PAN ID |
| Zigbee network (NWK) | Routing across the mesh, network-layer security with the network key | Encrypted NWK payloads until you give Wireshark the key |
| Application support (APS) | Endpoints, bindings, link-key security for joining | Transport Key commands during joining |
| Zigbee Cluster Library (ZCL) | Standard clusters and commands | On/Off, Level, Color, Door Lock, IAS Zone (alarms) |

Common clusters:

| Cluster ID | Name | Example command |
| --- | --- | --- |
| 0x0006 | On/Off | On, Off, Toggle |
| 0x0008 | Level Control | Move to level |
| 0x0101 | Door Lock | Lock, Unlock (with an optional PIN) |
| 0x0500 | IAS Zone | Alarm sensor status changes |
| 0x0402 | Temperature Measurement | Reported temperature |

## A worked example: your own network in Wireshark

With an 802.15.4 sniffer on your own hub's channel:

1. Capture while switching a bulb on and off from the app: frames from the hub to the bulb's short address appear, with encrypted NWK payloads.
2. Add the network key (many hubs show or export it; in your own network you can also capture a device joining) under Wireshark's Zigbee protocol preferences.
3. Now the same frames decode as ZCL On/Off commands to endpoint 1 of the bulb.
4. Pair a new sensor and watch the **Transport Key** command: if it's protected by the well-known default link key, Wireshark decrypts it and shows the network key, which is the weakness this Lesson describes. With an install code, it doesn't.

## What good looks like

- **Zigbee 3.0 with install codes** (or another unique joining key) for every device that supports them.
- **Joining windows** opened only by the user, briefly, and closed automatically.
- **Network key rotation** after devices are removed.
- **Signed over-the-air updates** for every device on the mesh.

## Recap

- IEEE 802.15.4 is the low-power 2.4 GHz radio under Zigbee and Thread: small frames, sleepy devices.
- Zigbee has a coordinator, routers that relay and sleeping end devices; clusters describe what a device does.
- One network key protects all traffic; it's delivered to new devices encrypted with a link key that is often a published default.
- Capture a join with the default key and you have the network key. Install codes fix that.
- Channels 11–26 share 2.4 GHz with Wi-Fi; the stack runs from 802.15.4 frames through NWK and APS security to ZCL clusters.
- On your own network, giving Wireshark the network key turns encrypted frames into readable cluster commands.
