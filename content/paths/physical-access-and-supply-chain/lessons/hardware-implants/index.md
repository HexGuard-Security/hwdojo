---
title: Hardware implants
summary: What hardware implants are, where they sit, what they can do from inside a cable or a board, and how they're found.
minutes: 8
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

## Recap

- Implants add hidden behaviour in cables, in line with connections, on boards or as replaced parts.
- What they can do depends on where they sit: keyboards, memory buses, debug lines.
- Find them by comparing with a known-good unit, X-ray, current and USB enumeration checks, and radio monitoring.
