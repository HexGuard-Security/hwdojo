---
title: Smart-home radios and secure links
level: CHH
icon: mesh
summary: How the mesh radios in smart homes work (Zigbee, Thread and Matter, Z-Wave), how devices protect their links with TLS, and how a new device is paired and given its keys.
status: draft
modules:
  - slug: mesh-radios
    title: Mesh radios
    items:
      - lesson: zigbee-and-802-15-4
      - lesson: thread-and-matter
      - lesson: z-wave
  - slug: securing-the-link
    title: Securing the link
    items:
      - lesson: tls-on-small-devices
      - lesson: pairing-and-provisioning
---
Light bulbs, door sensors, thermostats and smart plugs rarely use Wi-Fi. Most talk over low-power mesh radios: Zigbee, Thread or Z-Wave, relayed from device to device back to a hub. This Path explains how those networks are built, where their keys live, and what has gone wrong in real products.

The second half is about the link itself: how small devices use TLS to talk to the cloud and how they check (or fail to check) who they're talking to, and how a brand-new device joins a network and gets its keys, which is the moment most attacks aim for.

It follows [Wireless basics](lesson:wireless-basics/radio-fundamentals). As there, listening is broadly legal in most countries but transmitting isn't: work on your own devices and check your local rules.
