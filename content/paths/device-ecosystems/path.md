---
title: Devices and their ecosystems
summary: A connected device is one part of a system with a cloud, a phone app and an update service. How those parts fit together, how they talk, and where the weaknesses between them are.
level: CHH
icon: cloud
status: draft
modules:
  - slug: the-system
    title: The whole system
    items:
      - lesson: how-connected-devices-fit-together
      - lesson: mqtt-and-device-clouds
      - lesson: companion-apps
  - slug: on-the-network
    title: Updates and the local network
    items:
      - lesson: ota-updates
      - lesson: local-network-services
---
The device on your bench is rarely the whole product. It talks to a cloud service, takes commands from a phone app, downloads updates, and offers services on the home network. A weakness in any of those can matter more than one in the device itself, and many of the worst problems sit in the gaps between them.

This Path maps that system and how its parts talk: MQTT and device clouds, the companion app, over-the-air updates and local network services. It assumes you've read [Firmware analysis](lesson:firmware-analysis/getting-the-image), since much of the evidence comes from the firmware and the app.

**The vendor's cloud isn't yours to test.** Watching what your own device sends and receives is fine; probing the vendor's servers, or other customers' devices through them, needs the vendor's permission, as in [Legal and ethical hardware hacking](lesson:getting-started/legal-and-ethics).
