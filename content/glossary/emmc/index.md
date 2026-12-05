---
title: eMMC
aka:
- embedded MultiMediaCard
definition: Flash memory with its own controller, packaged like a soldered-down SD card; common in phones, tablets and larger devices.
status: draft
related:
- lesson:wired-interfaces/spi-flash
- term:nand-flash
---
eMMC hides NAND's bad blocks behind a built-in controller, so a dump looks like a normal disk with partitions. It can be read with an SD card reader wired to its pins, or through the device itself.
