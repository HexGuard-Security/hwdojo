---
title: "Memory chips: from EEPROM to eMMC"
level: CHH
icon: memory
summary: "Every memory chip that holds a device's firmware and secrets: EEPROM, SPI NOR, raw NAND, eMMC and SD. How to identify them, read them in-circuit or off the board, deal with spare areas, ECC and bad blocks, and make sense of the filesystems and settings logs inside."
status: draft
modules:
  - slug: chips
    title: Knowing the chips
    items:
      - lesson: memory-families
      - lesson: spi-nor-in-depth
      - lesson: in-circuit-or-chip-off
  - slug: bigger-memories
    title: NAND, eMMC and what's inside
    items:
      - lesson: raw-nand
      - lesson: emmc-and-sd
      - lesson: flash-filesystems-and-layouts
      - lab: config-log
---
A device's memory chips hold everything worth finding: the bootloader, the kernel, the root filesystem, the settings, the keys, and often the history of every setting it has ever had. [Wired interfaces](path:wired-interfaces) showed you how to read an 8-pin SPI flash and an I2C EEPROM. This Path covers the rest of the family, from tiny EEPROMs to the eMMC chips in cameras, routers and cars, and what to do with the raw bytes once you have them.

It starts by telling the families apart and going deeper into SPI NOR flash, then weighs reading a chip on the board against removing it. The second Module moves to the bigger memories, raw NAND with its spare areas and bad blocks and eMMC with its hidden partitions, and finishes with the filesystems and logs that devices write into flash. The Lab puts the last of these into practice: a router whose settings live in a wear-levelled log, with five copies of the secret you're after.

Take [Wired interfaces](path:wired-interfaces) first.
