---
title: Readout protection
aka:
- RDP
- Code read protection
definition: A microcontroller setting that stops a debug probe from reading the chip’s internal flash.
status: draft
related:
- lesson:embedded-security/debug-lockdown
- term:swd
- term:debug-probe
---
Often set in levels: debug allowed but flash hidden, or debug disabled for good. Lowering the level usually erases the flash first, so you get the chip back but not its contents.
