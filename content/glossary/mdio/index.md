---
title: "MDIO"
aka:
- "Management Data Input/Output"
definition: "A slow two-wire bus a processor uses to read and write the registers of Ethernet PHYs and switch chips."
status: draft
related:
- lesson:usb-ethernet-and-can/ethernet-on-devices
- term:phy
---
On a board it is reachable at test pads or the PHY’s pins. Driving it directly can reconfigure a switch, for example to mirror another port’s traffic, without any software access.
