---
title: How USB works
summary: Hosts and devices, enumeration, descriptors and classes, and what you can learn about a device just by plugging it in.
minutes: 16
status: draft
---
## One host, many devices

USB has a strict hierarchy. A **host** (a computer, a phone, a router with a USB port) controls the bus. **Devices** only speak when the host asks. Hubs extend the bus into a tree. Some products can be either (USB On-The-Go, USB-C dual role), switching roles depending on what they're plugged into.

## Speeds and wires

| Version name | Speed | Wires used |
| --- | --- | --- |
| Low speed (USB 1.x) | 1.5 Mbit/s | D+ and D− |
| Full speed (USB 1.1) | 12 Mbit/s | D+ and D− |
| High speed (USB 2.0) | 480 Mbit/s | D+ and D− |
| SuperSpeed (USB 3.x) | 5–20 Gbit/s | Extra differential pairs (TX and RX) beside D+/D− |
| USB4 | 20–80 Gbit/s | USB-C only |

Most microcontrollers speak full speed; SoCs usually high speed. A capture tool must match the speed: a cheap logic analyzer can decode low and full speed, but high speed needs a dedicated USB analyser.

On a board, USB appears as a **differential pair** of traces (D+ and D−, side by side, equal length) from the connector to the processor, often through a small ESD-protection chip. Unpopulated USB footprints and test pads with D+/D− are worth noting: some boards keep a USB port for the factory only.

| Connector | Pins of interest |
| --- | --- |
| USB-A, micro-B | VBUS (5 V), D−, D+, GND (micro-B adds ID for On-The-Go) |
| USB-C | VBUS, GND, D+/D− (twice, for either orientation), two SuperSpeed pairs, **CC1/CC2** (configuration: who's host, how much power), **SBU1/SBU2** (sideband: alternate modes, sometimes debug) |

USB-C's CC pins also carry **USB Power Delivery** messages, which negotiate voltages up to 48 V: a reminder to measure before connecting anything to an unknown USB-C port on a board.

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

### Transfers and requests

Data moves in four **transfer types**:

| Type | Used for | Example |
| --- | --- | --- |
| Control | Enumeration, configuration, vendor commands | Every device has endpoint 0 for these |
| Bulk | Large data, no timing guarantee | Mass storage, firmware download |
| Interrupt | Small, regular data | Keyboards, mice, HID gadgets |
| Isochronous | Streams with guaranteed timing | Audio, webcams |

Every control transfer starts with an 8-byte **setup packet**:

| Field | Size | Meaning |
| --- | --- | --- |
| bmRequestType | 1 | Direction, type (standard, class or **vendor**), recipient |
| bRequest | 1 | The request number |
| wValue | 2 | A parameter, e.g. which descriptor |
| wIndex | 2 | Another parameter, e.g. interface or language |
| wLength | 2 | How many bytes of data follow or are expected |

Standard requests (GET_DESCRIPTOR, SET_ADDRESS, SET_CONFIGURATION) are the same for every device. **Vendor requests** (type bits set to vendor) are the manufacturer's own commands: in a capture of the vendor's tool or app, they're where factory functions such as "read memory", "write calibration" or "enter update mode" usually live.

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

A shortened `lsusb -v` for a smart speaker's service port:

```
Bus 001 Device 012: ID 1a86:7523 QinHeng Electronics CH340 serial converter    ← a USB-UART bridge
Bus 001 Device 013: ID 0483:df11 STMicroelectronics STM Device in DFU Mode       ← an STM32 in its DFU bootloader
  bInterfaceClass       254 Application Specific Interface
  bInterfaceSubClass      1 Device Firmware Update
  iInterface              4 @Internal Flash  /0x08000000/04*016Kg,01*064Kg,07*128Kg
```

Two findings straight away: a UART console reachable over USB (the CH340 bridge), and an STM32 exposing its ROM's DFU mode, whose interface string even describes the flash layout. Whether DFU can read the flash out depends on the chip's readout protection, which is the next thing to check (see [Debug lockdown](lesson:embedded-security/debug-lockdown)).

To see the traffic itself, a software capture on the host (usbmon on Linux, or Wireshark) shows every request and reply. A hardware USB analyser goes further, showing the bus before the host's drivers.

## Tools

| Tool | Use |
| --- | --- |
| `lsusb -v`, `usb-devices` (Linux); USB Device Tree Viewer (Windows) | Descriptors of connected devices |
| usbmon with Wireshark (Linux), USBPcap (Windows) | Capturing traffic between the host's drivers and the device |
| Hardware USB analysers (open-source and commercial) | Capturing the bus itself, including enumeration and errors |
| `dfu-util` | Talking to DFU interfaces |
| PyUSB, libusb | Sending your own control and bulk transfers to a device you own |
| A Raspberry Pi or board with USB gadget support | Acting as a USB device, to test how a host reacts |

## Going further

- Run `lsusb -v` on every USB device you own and find one with more interfaces than you expected.
- Capture a vendor's update or configuration tool talking to your own device, and list the vendor requests it uses.

## Recap

- A host controls the bus; devices answer. Some products switch roles.
- At enumeration, the host reads descriptors and picks a driver, trusting what the device says.
- Descriptors give IDs, interfaces, endpoints and strings; classes like HID, mass storage, CDC and DFU tell you what's offered.
- `lsusb -v` and a traffic capture reveal consoles, update modes and hidden interfaces.
- Speeds range from 1.5 Mbit/s to tens of Gbit/s; USB-C adds CC (roles and power) and SBU (sideband) pins.
- Control transfers start with an 8-byte setup packet; vendor requests carry the manufacturer's own commands.
