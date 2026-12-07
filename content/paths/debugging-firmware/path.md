---
title: Debugging firmware with OpenOCD and GDB
level: CHH
icon: bug
summary: "Go beyond dumping flash: drive OpenOCD from its config files to its TCL commands, debug live firmware with GDB breakpoints and watchpoints, read RTT, SWO and fault registers, and use JTAG's boundary scan and IDCODEs to identify chips and pins."
status: draft
modules:
  - slug: live-debugging
    title: Live debugging
    items:
      - lesson: openocd-in-depth
      - lesson: gdb-on-a-target
      - lab: flip-a-flag-in-ram
  - slug: under-the-hood
    title: Under the hood
    items:
      - lesson: tracing-and-faults
      - lesson: jtag-boundary-scan
---
In [Wired interfaces](path:wired-interfaces) you connected a probe over SWD and dumped a chip's memory. A debug port can do much more. With the core halted you can read every register, set a breakpoint on the function that checks a PIN, watch a variable change, single-step through a decryption routine, or read a device's own log output from RAM. JTAG adds boundary scan, which reads and drives a chip's pins directly.

This Path makes you fluent with the two tools that do most of this: **OpenOCD**, which talks to the probe and the chip, and **GDB**, which debugs the firmware. Then it looks under the hood at tracing and fault registers, and at JTAG itself. Use it on devices you own or are authorised to test; on the Bench, the SWD Labs are a safe place to practise.
