---
title: Back-powering
aka:
- back-feeding
definition: Powering a whole board by accident through one chip’s supply pin, as happens when a programmer reads a flash chip in-circuit.
status: draft
related:
- lesson:wired-interfaces/spi-flash
- term:chip-off
- term:soic-clip
---
A back-powered processor can wake up and use the same SPI lines as your programmer, which corrupts the read. Hold the processor in reset, read twice and compare, or take the chip off the board.
