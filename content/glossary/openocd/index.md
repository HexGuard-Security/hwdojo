---
title: OpenOCD
aka:
- Open On-Chip Debugger
definition: Open-source software that talks to debug probes and chips over JTAG and SWD, and serves a GDB connection.
status: draft
related:
- lesson:wired-interfaces/jtag-and-swd
- term:debug-probe
- term:swd
---
OpenOCD is configured with an interface file for the probe and a target file for the chip. Its commands can halt the core, dump memory to a file and write flash.
