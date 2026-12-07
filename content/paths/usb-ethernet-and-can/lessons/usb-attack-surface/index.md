---
title: The USB attack surface
summary: Attacks in both directions, from malicious devices that a host trusts to hosts that probe a device's update modes, debug interfaces and parsers.
minutes: 13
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

## A test plan for a product's USB ports

For each USB port on a product you're assessing, work through the same questions:

| Question | How to find out | What good looks like |
| --- | --- | --- |
| Is the port host, device, or both? | Plug in a known device and a known host; check USB-C role behaviour | Documented and limited to what the product needs |
| What does it enumerate as (device ports)? | `lsusb -v` on your computer | Only the interfaces the product uses; no factory interfaces in production |
| Which update or recovery modes exist? | Button combinations at plug-in, vendor documentation, the firmware | Updates signed and verified; no readout of firmware |
| What does it do with storage (host ports)? | Plug in a stick with harmless files named like updates, configs and media | Nothing runs or installs automatically; files are verified before use |
| Which classes does it accept (host ports)? | Plug in a keyboard, a network adapter, a serial adapter | Only the classes it needs; others are ignored |
| Is the port reachable without opening the case? | Look at the product as delivered | Service ports covered or disabled in production |

## A worked example

A home router has a USB port for sharing a printer or storage. Testing on your own router:

1. A stick with an empty file named after the router's firmware (found in its manual as the "USB update" file name) is detected, and the web interface offers to install it. Next question: does the update check a signature? That's the [Over-the-air updates](lesson:device-ecosystems/ota-updates) checklist again, through a different door.
2. A USB keyboard is accepted, and typing on it reaches a login prompt on the router's console: the kernel loads HID drivers and runs a console on it. A port meant for printers gives physical-access login attempts a convenient place to start.
3. A USB serial adapter is recognised as `/dev/ttyUSB0` in the router's log: drivers for many classes are built in, enlarging what the port accepts.

Each is a finding of its own, and each comes with an obvious recommendation: verify updates, build only the drivers the port needs, and don't put a console on input devices.

## Defences on the host side

| Defence | What it does |
| --- | --- |
| Device authorisation (Linux `authorized` flags, USBGuard; enterprise endpoint policy) | Blocks new USB devices until allowed by policy |
| Disabling autorun and automatic mounting | Stops files on storage from being acted on without the user |
| Restricting HID devices | Prompts before trusting a new keyboard, or limits keyboards to known IDs |
| Charge-only cables and data blockers | Connect power without data for charging from untrusted ports |
| Physical port blockers and internal-only headers | Reduce who can reach a port at all |

## Recap

- USB attacks go both ways: devices attacking hosts, and hosts probing devices.
- Malicious devices inject keystrokes, impersonate other classes, or exploit host driver bugs.
- On a device, test update modes, debug and factory interfaces, exposed storage and parsers.
- On a host, test what it does automatically with storage and which drivers it loads.
- Use one test plan per port: role, interfaces, update modes, storage handling, accepted classes and reachability.
- Host-side defences include device authorisation, no autorun, restricted HID, charge-only connections and port blockers.
