---
title: What physical access really gives
summary: The kinds of physical access an attacker can have, what each one makes possible, and why the threat model starts with how long and how often they can touch the device.
minutes: 8
status: draft
---
## "Physical access" isn't one thing

A device on a shelf in your home, a smart lock on a front door, a payment terminal in a shop and a server in a locked data centre all face physical attackers, but very different ones. The useful questions are:

- **How long?** Seconds (a passer-by), minutes (an "evil maid" in a hotel room), hours or days (a stolen or bought device).
- **How often?** Once, or repeatedly, so that the attacker can come back after preparing.
- **Is it noticed?** Must the device look untouched afterwards, or does nobody check?
- **Which unit?** The victim's own device, or any unit of the same model bought for study.

## A bought unit is the most common case

Most of this course assumes the last case: you have your own copy of the product and unlimited time. That's how real vulnerabilities are usually found. Anything you learn from your unit (a debug port, a firmware bug, a key shared across all devices) may then be used against other units *without* touching them, through the network or the radio. Physical access to one unit is often the first step to a remote attack on all of them.

## What a few seconds or minutes give

With brief access to the victim's own device, attackers look for things that need no disassembly:

- **External ports:** USB, a serial console on a connector, an SD card slot, a reset or pairing button.
- **Boot options:** a key held at power-on that enters a recovery or update mode.
- **Removable storage:** a memory card holding configuration, logs or keys.
- **Quick implants:** a small device plugged into a port or between a cable and the device (see the Lesson on hardware implants).

## What hours give

Opening the case brings everything from the earlier Paths into play: the [UART](term:uart) console, the [SWD](term:swd) or [JTAG](term:jtag) port, reading the [SPI flash](term:spi-flash), sniffing buses, and if needed [chip-off](term:chip-off) reading. With days and a few spare units, [fault injection](term:fault-injection) and [side channels](term:side-channel) become realistic too.

## So what does "already won" mean?

It means a well-resourced attacker with enough time and units can usually extract what's stored on a device. It doesn't mean defences are pointless. Good design aims to make sure that:

- One unit's secrets don't unlock the others (per-device keys).
- Brief access isn't enough (no open ports, no unauthenticated recovery mode).
- Tampering is detectable or destroys the secrets (next Lesson).
- What can be extracted isn't worth much (no secrets the device doesn't need).

## Recap

- Ask how long, how often, whether it must go unnoticed, and whose unit.
- A bought unit with unlimited time is how most vulnerabilities are found, and they often become remote attacks on every unit.
- Seconds or minutes target external ports, boot options, removable storage and implants; hours open the case.
- Defences aim to keep secrets per-device, deny brief access, detect tampering and minimise what's stored.
