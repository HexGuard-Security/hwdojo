---
title: Z-Wave
summary: The sub-GHz smart-home mesh, how its controller and node IDs work, the difference between S0 and S2 security, and why downgrades matter.
minutes: 8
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

## Recap

- Z-Wave is a sub-GHz smart-home mesh with a home ID, node IDs and command classes.
- Unsecured devices send commands in the clear; S0 delivers its key under a fixed all-zero key; S2 uses an authenticated key exchange with a printed DSK.
- Check the security level each device actually uses: downgrades to S0 have been demonstrated.
- The hub's own software and hardware are part of the attack surface.
