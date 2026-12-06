---
title: USB, Ethernet and CAN
level: CHH
icon: connector
summary: The wired buses that connect devices to the outside world, how they work underneath, and what attackers look for in each.
status: draft
modules:
  - slug: usb
    title: USB
    items:
      - lesson: usb-basics
      - lesson: usb-attack-surface
  - slug: ethernet
    title: Ethernet
    items:
      - lesson: ethernet-on-devices
  - slug: can
    title: CAN bus
    items:
      - lesson: can-bus-basics
      - lesson: can-attack-surface
      - lab: decode-the-can-bus
---
[Wired interfaces](path:wired-interfaces) covered the buses inside a device: UART, I2C, SPI and debug ports. This Path covers the ones that connect a device to everything else. USB is on almost every gadget. Ethernet links routers, cameras and industrial controllers. CAN ties together the computers in every modern car and many machines.

Each is more complex than a UART, but the attacker's questions are the same: what does the device expose on this connector, what does it trust, and what was left in for the factory?
