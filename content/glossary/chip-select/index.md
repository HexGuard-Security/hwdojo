---
title: Chip select
aka:
- CS
- CS#
- SS
- nCS
definition: An SPI signal, active low, that tells one chip on a shared bus that the controller is talking to it.
status: draft
related:
- lesson:wired-interfaces/spi-flash
- term:spi
---
Every SPI chip has its own chip-select line. The # or n in a name such as CS# means active low: the chip listens while the line is held at 0 V.
