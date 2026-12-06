---
title: How USB works
summary: Hosts and devices, enumeration, descriptors and classes, and what you can learn about a device just by plugging it in.
minutes: 9
status: draft
---
## One host, many devices

USB has a strict hierarchy. A **host** (a computer, a phone, a router with a USB port) controls the bus. **Devices** only speak when the host asks. Hubs extend the bus into a tree. Some products can be either (USB On-The-Go, USB-C dual role), switching roles depending on what they're plugged into.

## Enumeration

When a device is plugged in, the host **enumerates** it:

1. It resets the device and gives it an address.
2. It reads the device's **descriptors**: structured data that describe what the device is.
3. It picks a driver based on what the descriptors say, and configures the device.

This happens before any user sees anything, and the host largely believes what the device tells it.

## Descriptors

The descriptors tell you a lot:

- **Device descriptor:** the vendor ID (VID) and product ID (PID), the USB version, and the device's class if it has one.
- **Configuration and interface descriptors:** how many interfaces the device offers and what each one is. One physical device can be several at once, say a keyboard and a storage device.
- **Endpoint descriptors:** the channels data flows through, their direction and type.
- **String descriptors:** manufacturer, product name and serial number, as text.

## Classes

Standard **classes** let one driver serve many products:

| Class | What it is |
| --- | --- |
| HID | Keyboards, mice, game controllers, and many gadgets that use HID as a simple data channel |
| Mass storage | USB sticks, card readers |
| CDC | Serial ports over USB (a common console path) |
| DFU | Device Firmware Upgrade: a standard way to load new firmware |
| Vendor-specific | Anything the manufacturer invented, with its own driver or app |

## Reading a device

On Linux, `lsusb -v` lists every descriptor of every connected device. That alone often reveals:

- Which USB-to-serial chip a board uses, and so where its [UART](term:uart) console is.
- A DFU interface, meaning firmware can be loaded over USB.
- Extra interfaces the product doesn't advertise: a debug serial port, a vendor interface for the factory tool.

To see the traffic itself, a software capture on the host (usbmon on Linux, or Wireshark) shows every request and reply. A hardware USB analyser goes further, showing the bus before the host's drivers.

## Recap

- A host controls the bus; devices answer. Some products switch roles.
- At enumeration, the host reads descriptors and picks a driver, trusting what the device says.
- Descriptors give IDs, interfaces, endpoints and strings; classes like HID, mass storage, CDC and DFU tell you what's offered.
- `lsusb -v` and a traffic capture reveal consoles, update modes and hidden interfaces.
