---
title: "USB descriptor"
aka:
- "Descriptor"
definition: "Structured data a USB device gives the host at enumeration, describing its IDs, interfaces, endpoints and names."
status: draft
related:
- lesson:usb-ethernet-and-can/usb-basics
- term:dfu
---
The host picks drivers from what the descriptors say and largely believes them. lsusb -v prints them all.
