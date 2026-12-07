---
title: Hardware implants
summary: What hardware implants are, where they sit, what they can do from inside a cable or a board, and how they're found.
minutes: 12
status: draft
---
## Hardware that works for someone else

A **hardware implant** is a component added to a device, a cable or a board so that it secretly does something for an attacker: record keystrokes, inject commands, leak data, or give remote access. Implants range from cheap off-the-shelf gadgets to tiny custom parts hidden on a circuit board.

## Where implants sit

- **Inside a cable.** A USB cable that looks normal but contains a microcontroller and a radio. Plugged in, it acts as a keyboard and types commands, or offers a wireless link to the attacker.
- **In line with a connection.** A small device between a keyboard and a computer, or on a network cable, that records or alters traffic.
- **On the board.** An extra chip soldered onto a bus such as [SPI](term:spi) or [I2C](term:i2c), where it can watch or change what passes, for example rewriting the firmware as it's read from [flash](term:spi-flash).
- **Replacing a part.** A component swapped for a lookalike with extra functions: a "flash chip" that serves modified code under some conditions.

## What an implant can do

The position decides the power:

- On a keyboard or USB link: capture what's typed, or type for the attacker.
- On a memory bus: change code or data as it's read, defeating checks that happened earlier.
- On a debug or power line: hold the device in a mode the attacker wants, or inject faults.
- Anywhere with a radio: send what it learns somewhere else, and receive commands.

An implant on a bus between a processor and its boot flash is particularly powerful if the device only verifies the firmware once (the time-of-check problem from the secure boot Lesson).

## Finding implants

- **Compare with a known-good unit:** photographs of both sides, part markings, the number and position of every part. An extra component, a different marking, or a bodge wire stands out.
- **X-ray** both the device and suspicious cables. Hidden chips show up clearly.
- **Measure:** unexpected current draw when idle, or a cable that enumerates as more than one USB device.
- **Watch the radio:** an implant that phones home must transmit.

## A detection checklist

| Method | Catches | Cost and effort |
| --- | --- | --- |
| Visual comparison with a known-good unit, both sides, under magnification | Extra parts, changed markings, rework, flux residue, bodge wires | Low; needs a reference unit or vendor photos |
| Weighing the device or cable | Added parts or batteries (grams matter for cables) | Very low; needs a reference |
| Current draw at idle and during use | Extra active electronics, especially radios | Low; a USB power meter or bench supply |
| USB enumeration (`lsusb -v`, a USB cable tester) | Cables or devices that present extra interfaces, such as a keyboard inside a "charging" cable | Low |
| RF survey with an SDR or spectrum analyser | Implants that transmit | Medium |
| X-ray | Hidden chips in cables, under parts, inside packages | High; specialist service |
| Firmware and flash comparison | Modified firmware served by an implant or a swapped part | Medium; see [Verifying hardware](lesson:physical-access-and-supply-chain/verifying-hardware) |

## A worked example: checking a cable

A USB cable left on a shared desk:

1. Plug it into a **USB data blocker** or a cable tester, not straight into a computer.
2. Its weight is 6 g heavier than the same model from the shop: something is in it.
3. On an isolated test machine running `lsusb`, it enumerates as a **HID keyboard** plus a vendor-specific device, rather than appearing as nothing (a plain cable is invisible to the host).
4. A USB power meter shows it drawing current with nothing on the other end.

Each check is cheap and none requires cutting the cable. Report it, keep it as evidence, and don't plug it into anything else.

## Defences

- **Buy from controlled sources** and keep spares that can serve as reference units.
- **Restrict USB devices** on computers (device authorisation, blocking unknown keyboards).
- **Use data blockers or charge-only cables** for charging from shared ports.
- **Inspect** devices that have been out of your control, with the checks above.
- **Design devices to verify firmware every boot and keep it encrypted**, so a part on the bus learns and changes less.

## Recap

- Implants add hidden behaviour in cables, in line with connections, on boards or as replaced parts.
- What they can do depends on where they sit: keyboards, memory buses, debug lines.
- Find them by comparing with a known-good unit, X-ray, current and USB enumeration checks, and radio monitoring.
- Cheap checks (weight, current, enumeration through a blocker) catch many cable implants without opening anything.
- Controlled sourcing, USB restrictions, inspection and firmware verified at every boot are the defences.
