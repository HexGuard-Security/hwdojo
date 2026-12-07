---
title: Zigbee and IEEE 802.15.4
summary: The low-power radio under Zigbee and Thread, how a Zigbee network is organised, where its keys come from, and why joining is the weak moment.
minutes: 10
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

## Recap

- IEEE 802.15.4 is the low-power 2.4 GHz radio under Zigbee and Thread: small frames, sleepy devices.
- Zigbee has a coordinator, routers that relay and sleeping end devices; clusters describe what a device does.
- One network key protects all traffic; it's delivered to new devices encrypted with a link key that is often a published default.
- Capture a join with the default key and you have the network key. Install codes fix that.
