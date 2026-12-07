---
title: Ethernet on embedded devices
summary: The parts behind an Ethernet port (MAC, PHY, magnetics, switch chips), the management buses between them, and what they expose to an attacker.
minutes: 15
status: draft
---
## What's behind the socket

An Ethernet port on a router, camera or controller is a chain of parts:

- **The connector and magnetics:** transformers (often inside the connector) that isolate the device from the cable.
- **The PHY:** a chip that turns signals on the cable into bits, and handles link speed and duplex.
- **The MAC:** usually inside the main processor, it builds and reads Ethernet frames.
- **On routers and many industrial devices, a switch chip** between the PHYs and the processor, connecting several ports and deciding which frames go where.

::figure[The chain behind an Ethernet port. Data flows over the RGMII buses; the processor configures the PHY and switch over the slower MDIO bus.]{src="./ethernet-chain.svg" alt="Five boxes left to right: RJ-45 (cable), Magnetics (isolation transformers), PHY (line signals to bits), Switch (ports, VLANs, mirroring) and SoC MAC (frames), joined by lines labelled pairs and RGMII. A dashed line from the SoC to the PHY and switch is labelled MDIO/MDC, the management bus for PHY and switch registers."}

Between the MAC and the PHY run two kinds of connection: a data interface (MII, RMII or RGMII, a parallel bus carrying frames) and a management bus, **MDIO**, a slow two-wire bus the processor uses to configure the PHY or switch registers.

### Wires and buses

|  | 10/100 Mbit/s | Gigabit |
| --- | --- | --- |
| Pairs used | 2: pins 1–2 transmit, 3–6 receive | All 4, both directions |
| MAC–PHY bus | MII (16 pins, 25 MHz) or RMII (7–9 pins, 50 MHz) | RGMII (12 pins, 125 MHz) or SGMII (serial) |

**MDIO** has two lines: MDC (a clock up to a few MHz, driven by the processor) and MDIO (bidirectional data). Each transaction addresses one of 32 PHYs and one of 32 registers. A few registers are standard on every PHY:

| Register | Name | Contains |
| --- | --- | --- |
| 0 | Basic Control | Reset, speed, auto-negotiation, loopback, power down |
| 1 | Basic Status | Link up, negotiation complete, abilities |
| 2, 3 | PHY Identifier | The manufacturer's OUI and model: identifies the chip |
| 4, 5 | Auto-negotiation advertisement and partner ability | What each end offered |

Switch chips (Realtek RTL8367, MediaTek MT7530, Broadcom BCM53xx, Marvell 88E6xxx) put hundreds of vendor-specific registers behind the same bus: VLAN tables, port isolation, mirroring. Their datasheets are often under NDA, but open-source drivers (in Linux's DSA subsystem and OpenWrt) document many of them.

## What an attacker looks at

**The network services.** Everything the device runs on its IP address: web interfaces, Telnet or SSH left from development, discovery protocols, update servers, vendor protocols. This is usually where the first vulnerability is, and it's covered by ordinary network testing tools.

**The switch.** A switch chip has its own configuration: VLANs, which ports can talk to which, and often a mirroring feature that copies one port's traffic to another. If an attacker can change switch registers, they can see traffic meant for other ports, or join networks they should be kept out of.

**The management bus.** On the board, [MDIO](term:mdio) is reachable at test pads or the PHY's pins. Watching it with a [logic analyzer](term:logic-analyzer) shows how the processor configures the switch; driving it directly can reconfigure the switch without any software access at all.

**Unused ports and modes.** A switch port wired to a pin header for factory testing, a PHY strapped into a test mode, or a second MAC that brings up a debug network.

## A worked example: surveying your own camera

On a network you control, with the camera's address known:

```
$ nmap -sV -p- 192.168.50.23
PORT      STATE SERVICE  VERSION
23/tcp    open  telnet   BusyBox telnetd
80/tcp    open  http     Boa httpd 0.94.14rc21
554/tcp   open  rtsp
8000/tcp  open  http-alt
34567/tcp open  unknown
```

Five services where the product needs two (the web interface and RTSP). Telnet should not be listening on a shipped product; the web server is a version from the early 2000s; and port 34567 is a vendor protocol worth identifying from the firmware (see [Reading what you found](lesson:firmware-analysis/reading-what-you-found)). The [Local network services](lesson:device-ecosystems/local-network-services) Lesson covers testing each one.

To watch a device's traffic without changing anything on it, put it on a **managed switch with port mirroring** (a feature for exactly this purpose) and capture the mirrored port with Wireshark.

## Industrial Ethernet

Factories use Ethernet with protocols like Modbus/TCP, EtherNet/IP and PROFINET. Many were designed for closed networks and have no authentication: anyone who can reach the device on the network can read and write its values. Finding these on a device's network is often more important than any hardware attack.

| Protocol | Port | Authentication in the base protocol |
| --- | --- | --- |
| Modbus/TCP | 502 | None |
| EtherNet/IP (CIP) | 44818, 2222 | None in older versions; CIP Security adds TLS |
| PROFINET | Layer 2 and 34962–34964 | None in older versions; security classes added later |
| BACnet/IP (building automation) | 47808 (UDP) | None; BACnet Secure Connect adds TLS |
| Siemens S7comm | 102 | Weak or none in older devices |
| OPC UA | 4840 | Supports certificates and encryption |

Identifying which of these a device speaks is safe and quick (a port scan of your own device, or the firmware). Writing values to industrial equipment is not something to experiment with: it moves real machinery. Test only on equipment you own, isolated from anything it controls, or in a lab.

## What good looks like

- Only the services the product needs, each authenticated, with no development leftovers such as Telnet.
- Switch configuration that can't be changed from untrusted ports, and factory ports disabled.
- Industrial devices using the secured versions of their protocols, on segmented networks.

## Going further

- Read a PHY's datasheet register map; reading registers 2 and 3 identifies the chip on any board you probe.
- Survey every networked device in your home with nmap and compare what each actually needs.

## Recap

- Behind the socket: magnetics, PHY, MAC and often a switch chip, linked by a data bus and the MDIO management bus.
- Network services are usually the first place to look.
- Switch configuration controls who sees what; MDIO on the board can change it directly.
- Look for factory ports and test modes, and for industrial protocols without authentication.
- MDIO registers 0–5 are standard on every PHY; registers 2 and 3 identify it.
- Survey your own device's services, watch traffic through a mirrored switch port, and treat industrial protocols with care.
