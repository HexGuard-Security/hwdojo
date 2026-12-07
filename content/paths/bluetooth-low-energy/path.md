---
title: Bluetooth Low Energy in depth
level: CHH
icon: radio
summary: "BLE from the radio up: channels, PHYs and addresses, the advertising data devices broadcast, GATT services and characteristics, pairing and bonding with their real security levels, and how to sniff and assess a BLE device."
status: draft
modules:
  - slug: how-ble-works
    title: How BLE works
    items:
      - lesson: radio-and-link-layer
      - lesson: advertising-data
      - lesson: gatt-in-depth
  - slug: securing-and-testing
    title: Security and testing
    items:
      - lesson: pairing-and-bonding
      - lesson: sniffing-and-assessing-ble
---
Bluetooth Low Energy is how phones talk to locks, scales, trackers, medical sensors, light bulbs, toys and car keys. For many devices it's the only interface exposed to the outside world, and the phone app on the other end is often trusted to enforce security the device itself doesn't.

[Wireless basics](path:wireless-basics) introduced BLE's layers and the mistakes that matter. This Path goes deeper: how the radio hops and how devices identify themselves, how to decode the advertising data any phone can see, what GATT really exposes, what each pairing method actually protects against, and how to put it together into a sniffing setup and an assessment of a device you own or are authorised to test.
