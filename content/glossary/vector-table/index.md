---
title: Vector table
aka:
- interrupt vector table
definition: 'The list of addresses a Cortex-M processor reads at reset and on each interrupt: the initial stack pointer, then the reset handler and the other handlers.'
status: draft
related:
- lesson:firmware-reverse-engineering/loading-into-ghidra
- term:bootloader
- term:thumb
---
Its second word, the reset handler, is where the firmware starts: follow it to find main. On an RP2040 the table follows the 256 bytes of boot2 at 0x10000100.
