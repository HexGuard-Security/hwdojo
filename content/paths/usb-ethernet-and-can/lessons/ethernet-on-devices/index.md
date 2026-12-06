---
title: Ethernet on embedded devices
summary: The parts behind an Ethernet port (MAC, PHY, magnetics, switch chips), the management buses between them, and what they expose to an attacker.
minutes: 9
status: draft
---
## What's behind the socket

An Ethernet port on a router, camera or controller is a chain of parts:

- **The connector and magnetics:** transformers (often inside the connector) that isolate the device from the cable.
- **The PHY:** a chip that turns signals on the cable into bits, and handles link speed and duplex.
- **The MAC:** usually inside the main processor, it builds and reads Ethernet frames.
- **On routers and many industrial devices, a switch chip** between the PHYs and the processor, connecting several ports and deciding which frames go where.

Between the MAC and the PHY run two kinds of connection: a data interface (MII, RMII or RGMII, a parallel bus carrying frames) and a management bus, **MDIO**, a slow two-wire bus the processor uses to configure the PHY or switch registers.

## What an attacker looks at

**The network services.** Everything the device runs on its IP address: web interfaces, Telnet or SSH left from development, discovery protocols, update servers, vendor protocols. This is usually where the first vulnerability is, and it's covered by ordinary network testing tools.

**The switch.** A switch chip has its own configuration: VLANs, which ports can talk to which, and often a mirroring feature that copies one port's traffic to another. If an attacker can change switch registers, they can see traffic meant for other ports, or join networks they should be kept out of.

**The management bus.** On the board, [MDIO](term:mdio) is reachable at test pads or the PHY's pins. Watching it with a [logic analyzer](term:logic-analyzer) shows how the processor configures the switch; driving it directly can reconfigure the switch without any software access at all.

**Unused ports and modes.** A switch port wired to a pin header for factory testing, a PHY strapped into a test mode, or a second MAC that brings up a debug network.

## Industrial Ethernet

Factories use Ethernet with protocols like Modbus/TCP, EtherNet/IP and PROFINET. Many were designed for closed networks and have no authentication: anyone who can reach the device on the network can read and write its values. Finding these on a device's network is often more important than any hardware attack.

## Recap

- Behind the socket: magnetics, PHY, MAC and often a switch chip, linked by a data bus and the MDIO management bus.
- Network services are usually the first place to look.
- Switch configuration controls who sees what; MDIO on the board can change it directly.
- Look for factory ports and test modes, and for industrial protocols without authentication.
