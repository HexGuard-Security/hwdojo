---
title: What a device's USB descriptors give away
summary: Before you open a device, plug it in and read its descriptors. Five things to look for in lsusb -v, and what each one tells you.
status: draft
cover: ./cover.svg
coverAlt: A USB plug on the left and, on the right, a list of descriptor lines with three of them highlighted, a serial interface, a DFU interface and a vendor interface
related:
  - lesson:usb-ethernet-and-can/usb-basics
  - lesson:usb-ethernet-and-can/usb-attack-surface
  - term:usb-descriptor
  - term:dfu
---
The cheapest test in hardware hacking takes ten seconds: plug the device into a Linux machine and run `lsusb -v`. The host has already asked the device to describe itself in detail, and the [descriptors](term:usb-descriptor) it got back often say more than the manual.

## 1. The vendor and product IDs

The first lines give `idVendor` and `idProduct`. Search them. They often identify the actual chip inside (a USB-to-serial bridge, a microcontroller's built-in bootloader) rather than the brand on the box, and sometimes reveal that the product is a rebadged reference design with public documentation.

## 2. How many interfaces it has

Count the interface descriptors. A simple gadget that shows three interfaces is doing more than it says. Each extra one is something to investigate.

## 3. A serial interface

An interface with class CDC (Communications) or a known USB-serial chip means the host gets a serial port. Open it at common baud rates: a console, a debug menu or a factory command shell may be waiting there, without opening the case.

## 4. DFU or a vendor update interface

Interface class `0xFE`, subclass `0x01` is [DFU](term:dfu): the device can take new firmware over USB. Tools such as dfu-util can list its memory regions and sometimes upload (read) them. A vendor-specific interface (class `0xFF`) is often the factory programming tool's channel.

## 5. The strings

Manufacturer, product and serial strings sometimes contain internal project names, build dates or firmware versions. A serial number that follows a simple pattern may matter if it's used to derive keys.

## Then capture

If anything looks interesting, run the vendor's own app or tool while capturing USB traffic (usbmon and Wireshark on Linux). Watching what the official tool sends to a vendor interface is usually the fastest way to learn its protocol.
