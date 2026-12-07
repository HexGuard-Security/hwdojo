---
title: Z-Wave
summary: The sub-GHz smart-home mesh, how its controller and node IDs work, the difference between S0 and S2 security, and why downgrades matter.
minutes: 13
status: draft
---
## A smart-home mesh below 1 GHz

**Z-Wave** is a mesh radio for home automation, popular in alarm systems, locks and professional installs. Unlike Zigbee and Thread it runs below 1 GHz (around 868 MHz in Europe, 908 MHz in North America, other bands elsewhere), which goes through walls better and avoids the crowded 2.4 GHz band.

A Z-Wave network has a **home ID** (chosen by the primary controller) and gives each device a **node ID**. Mains-powered nodes repeat messages for others. Commands are grouped into **command classes**: Switch Binary, Door Lock, Sensor Multilevel and so on.

## Security: none, S0 and S2

Z-Wave devices can join with three levels of protection:

- **No security.** Commands are sent in the clear and can be read and replayed. Still common for lights and sensors.
- **S0**, the original security scheme. During inclusion the network key is sent to the device encrypted with a fixed, all-zero key. Anyone capturing inclusion can recover the network key.
- **S2**, the current scheme. Inclusion uses an elliptic-curve key exchange, authenticated by a **DSK** (a code printed on the device, often as a QR code) that the installer enters or scans. It also separates keys by security class, so a light bulb never holds the key used for locks.

## Downgrades

When a device and a controller both support S2 but something in the inclusion tells them to fall back to S0 or no security, they may comply. Research has shown practical downgrade attacks on real products: interfere with inclusion and the lock ends up on S0, whose key can then be captured. A good assessment checks which security level each device actually ended up with, not which one it supports.

## What else to look at

- **Replay** on unsecured command classes.
- **Inclusion mode** left open, or triggered remotely.
- **Controller software** on the hub, often a Linux system with the usual debug ports and services.
- **Region and frequency**: tools and devices are region-specific, so make sure your sniffer matches the device.

A software-defined radio or a Z-Wave USB stick with sniffer firmware captures traffic; open-source tools decode the frames.

## Regions and frequencies

| Region | Frequency |
| --- | --- |
| Europe | 868.4 / 868.42 / 869.85 MHz |
| USA and Canada | 908.4 / 908.42 / 916 MHz (Z-Wave Long Range adds 912 and 920 MHz) |
| India | 865.2 MHz |
| Australia and New Zealand | 919.8 / 921.4 MHz |
| Japan | 922.5 / 923.9 / 926.3 MHz |

Devices and sticks are built for one region; buy tools to match your devices.

## S2 security classes

S2 doesn't just encrypt: it separates devices into classes, each with its own key, so a compromised light can't command a lock:

| Class | Used for | Inclusion |
| --- | --- | --- |
| S2 Access Control | Locks, garage doors, alarm panels | DSK must be entered or scanned |
| S2 Authenticated | Most other devices with a DSK | DSK entered or scanned |
| S2 Unauthenticated | Devices without a way to confirm the DSK | No DSK check (vulnerable to a man in the middle during inclusion) |
| S0 (legacy) | Older devices | Network key under a fixed key |
| None | Simple devices | Plain text |

The controller's interface usually shows which class each device was granted. A lock granted anything less than S2 Access Control is a finding.

## A worked example: auditing your own network

On a Z-Wave controller you own:

1. List each device with its granted security class (most controller software shows it in the device details).
2. Note anything sensitive (locks, alarm sensors, garage controls) that isn't S2 Access Control or S2 Authenticated.
3. For each, check whether it supports S2 at all (its certification listing says). If it does and didn't get it, exclude and re-include it, scanning its DSK.
4. With a Z-Wave sniffer stick on your own network, confirm that commands to the lock are encrypted (S2 frames are encapsulated; unsecured commands show their command class in the clear).

## What good looks like

- **S2 Access Control** for locks and security devices, with the DSK scanned at inclusion.
- Controllers that **warn about downgrades** and don't silently accept S0.
- **Inclusion** started only locally, for a short time.

## Recap

- Z-Wave is a sub-GHz smart-home mesh with a home ID, node IDs and command classes.
- Unsecured devices send commands in the clear; S0 delivers its key under a fixed all-zero key; S2 uses an authenticated key exchange with a printed DSK.
- Check the security level each device actually uses: downgrades to S0 have been demonstrated.
- The hub's own software and hardware are part of the attack surface.
- Z-Wave frequencies differ by region; S2 separates devices into Access Control, Authenticated and Unauthenticated classes with separate keys.
- Audit each device's granted class; locks below S2 Access Control are findings.
