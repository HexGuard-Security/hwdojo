---
title: SWD
aka:
- Serial Wire Debug
definition: Arm’s two-wire debug interface, SWDIO and SWCLK, used to halt, inspect and program Cortex-M and many other Arm chips.
status: draft
related:
- lesson:wired-interfaces/jtag-and-swd
- lab:swd-dump
- term:debug-probe
- term:openocd
---
Through SWD you can stop the processor, read and write its registers and memory, and rewrite its flash. Manufacturers can lock it with read-out protection, but many products ship with it open.
