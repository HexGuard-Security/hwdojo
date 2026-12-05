---
title: JTAG
aka:
- IEEE 1149.1
- boundary scan
definition: A standard debug and test interface, using four or five signals, that can halt a processor and read its memory.
status: draft
related:
- lesson:wired-interfaces/jtag-and-swd
- term:swd
- term:openocd
---
JTAG uses TCK, TMS, TDI, TDO and an optional reset line. Many chips also use it for boundary scan, which tests the board's connections pin by pin.
