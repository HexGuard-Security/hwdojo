---
title: The USB attack surface
summary: Attacks in both directions, from malicious devices that a host trusts to hosts that probe a device's update modes, debug interfaces and parsers.
minutes: 8
status: draft
---
## Two directions

USB attacks go both ways:

- **A malicious device attacks a host.** The host trusts what the device claims to be.
- **A host attacks a device.** You plug the target into your computer, or connect your own gadget to its USB host port, and probe what it accepts.

## Malicious devices

- **Keystroke injection.** A device that enumerates as a keyboard and types commands at superhuman speed. Hosts accept keyboards without asking, so this works on most computers. See also [hardware implants](lesson:physical-access-and-supply-chain/hardware-implants).
- **Pretending to be something else.** A device that claims to be a network adapter can route the host's traffic through itself.
- **Bugs in the host's drivers.** Every class driver parses descriptors and data the device controls. A malformed descriptor can crash or compromise the host. Fuzzing USB hosts with programmable boards finds these regularly.

## Probing a device from the host side

When the target is a device, look for:

- **Firmware update modes.** DFU or a vendor update protocol: does it accept unsigned images? Can it also *read* firmware out?
- **Debug and factory interfaces.** Extra serial ports, vendor-specific interfaces used by a factory tool, or a mode entered by holding a button while plugging in.
- **Storage the device exposes.** A configuration file, logs or a firmware image on a mass-storage interface.
- **Parsers.** Whatever the device does with data you send: a printer's jobs, a MIDI device's messages, a storage device's file system.

## Probing a host from the device side

When the target is a USB *host* (a router, a car head unit, a TV), connect a device you control:

- Does it mount storage and run or read anything from it automatically (updates, configuration, media files)?
- How does it parse file systems and media from the stick? Those parsers are a classic attack surface.
- Which device classes does it load drivers for?

## Recap

- USB attacks go both ways: devices attacking hosts, and hosts probing devices.
- Malicious devices inject keystrokes, impersonate other classes, or exploit host driver bugs.
- On a device, test update modes, debug and factory interfaces, exposed storage and parsers.
- On a host, test what it does automatically with storage and which drivers it loads.
