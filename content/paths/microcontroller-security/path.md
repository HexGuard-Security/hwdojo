---
title: Microcontrollers and their protections
level: CHH
icon: chip
summary: "The microcontrollers inside most IoT products (ESP32, STM32, nRF52, RP2040 and their relatives): how to identify them, how their boot ROMs and bootloaders start them, what readout protection, flash encryption and secure boot really do on each, and how to check a device is configured the way its maker intended."
status: draft
modules:
  - slug: knowing-the-chip
    title: Knowing the chip
    items:
      - lesson: mcu-families
      - lesson: boot-roms-and-bootloaders
  - slug: protections
    title: Protections in practice
    items:
      - lesson: readout-protection
      - lesson: esp32-in-depth
      - lab: decode-the-nvs
---
Most connected devices are built around one of a handful of microcontroller families. Once you know them, a new board stops being a mystery: the chip's marking tells you its debug port, its boot ROM's options, where its firmware lives and which protections it could have switched on. Whether they actually were switched on is one of the most important questions in any hardware assessment.

This Path connects [Wired interfaces](path:wired-interfaces) and [Embedded security](path:embedded-security) to real parts. It starts with the families and how they boot, then looks at readout protection on STM32, nRF52, AVR and RP2040, and finishes with the ESP32, the chip you'll meet most often, from its flash layout to flash encryption and secure boot.
