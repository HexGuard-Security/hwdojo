---
title: Embedded Linux on devices
level: CHH
icon: binary
summary: "How routers, cameras, NAS boxes and gateways run Linux: the boot chain from ROM to init, U-Boot and its environment, the kernel and its device tree, the root filesystem and start-up scripts, and how a well-built device locks each stage down."
status: draft
modules:
  - slug: booting
    title: From power-on to the kernel
    items:
      - lesson: the-boot-chain
      - lesson: u-boot-in-depth
      - lesson: kernel-and-device-tree
      - lab: find-the-hidden-partition
  - slug: running-system
    title: The running system
    items:
      - lesson: root-filesystem-and-init
      - lesson: hardening-embedded-linux
---
Anything with a few megabytes of flash and a network port probably runs Linux: routers, IP cameras, NVRs, NAS boxes, smart TVs, printers, industrial gateways, car head units. They share an architecture: a boot ROM, a bootloader (usually U-Boot), a kernel with a device tree describing the hardware, and a root filesystem whose start-up scripts launch the device's services. Each stage hands control to the next, and each is a place where security is won or lost.

This Path walks through that chain the way an assessor reads it: from the boot log on a serial console and the images in a flash dump, to what a hardened device looks like at every stage. It builds on [Firmware analysis](path:firmware-analysis) and [Memory chips](path:memory-chips), and the Lab puts the device tree to work on a router whose flash holds more than its boot log admits.
