---
title: "Your first week of hardware hacking: a checklist"
summary: A practical first week, from a safe bench and a short shopping list to your first console, your first dump and good notes, without buying more than you need.
status: draft
cover: ./cover.svg
coverAlt: A checklist of seven days, with the first four ticked, beside a small router with its case open
related:
  - path:getting-started
  - lesson:getting-started/building-a-safe-lab
  - lesson:getting-started/essential-tools
  - lesson:getting-started/legal-and-ethics
  - lab:blink-serial
---
Hardware hacking has a reputation for needing a lab full of equipment. It doesn't, at least not to start. What it needs is a safe place to work, a few inexpensive tools, a device you're allowed to take apart, and the habit of writing things down. Here's a first week that gets you from nothing to a serial console and a firmware dump, one evening at a time.

## Day 1: rules and a bench

- **Read the rules first.** Work only on devices you own, or have written permission to test. Don't touch devices that are in use by someone else, connected to someone else's network, or that control anything safety-critical. [Legal and ethical ground rules](lesson:getting-started/legal-and-ethics) covers the detail.
- **Clear a bench.** A hard, non-flammable surface, good light, a power strip with a switch, and nothing you'd mind getting solder on. [Building a safe lab](lesson:getting-started/building-a-safe-lab) has the full list.
- **Stay low-voltage.** Pick targets powered by a USB cable or a low-voltage adapter. Anything that plugs straight into the mains, or contains large capacitors you can't account for, waits until you have experience.

## Day 2: a short shopping list

You don't need much. In rough order of usefulness:

- **A [multimeter](term:multimeter)** with continuity mode. The single most useful tool you'll own.
- **A USB-to-UART adapter** that supports 3.3 V. Make sure it doesn't force 5 V onto its data lines.
- **An 8-channel [logic analyzer](term:logic-analyzer)** that works with the open-source sigrok software.
- **Jumper wires and test hooks** (small grabbers that clip onto pads and pins).
- **A small screwdriver set** with security bits, because many cases use unusual screws.

A soldering iron and an SPI programmer with a test clip come next, but you can wait for them. [Essential tools](lesson:getting-started/essential-tools) explains what to look for in each.

## Day 3: choose a target

Good first targets are cheap, common, low-voltage and Linux-based. Older home routers, IP cameras and network storage boxes are classics: second-hand ones cost little, and they almost always have a serial console. Before you open it:

- Note the model and hardware revision from the label.
- Search for the model with "UART" or "serial console": someone may have documented the pads already.
- Download the vendor's firmware for the model, if it exists. You'll compare it with what's on the device later.

## Day 4: open it and look

- Photograph the board, both sides, before you touch anything. Photos are free and you will want them later.
- Identify the big chips: the processor, the RAM, and the [flash chip](term:spi-flash). Search each part number for its [datasheet](term:datasheet).
- Look for rows of three to five [test pads](term:test-pad) near the processor: the likely console.
- Note anything labelled: J-numbers, TX, RX, GND.

## Day 5: find the console

With the board **unpowered**, use continuity mode to find [ground](term:ground). Power it, and measure the candidate pads: a steady supply, a line that wanders during boot. Confirm transmit with the logic analyzer, work out the [baud rate](term:baud-rate), and connect the UART adapter. Then reset the device and **save the whole boot log to a file**. [Finding and talking to a UART console](lesson:wired-interfaces/uart-consoles) is the step-by-step version.

## Day 6: read what it told you

Go through the boot log line by line: the bootloader, RAM, flash chip and size, kernel version, the kernel command line, the partition table, the services that start. [What a boot log tells you](article:reading-a-boot-log) walks through a real-looking example. You'll finish the day knowing more about the device than its manual says.

## Day 7: get the firmware, and write it up

- If the bootloader lets you interrupt it, or a shell lets you in, read the flash partitions from the device.
- Otherwise, start with the vendor's download, and plan an SPI read for when you have the clip.
- Run `binwalk` over whatever image you have, and see what it finds.

Then write it up. A page of notes per device: model, photos, chips and datasheets, the console pads and settings, the boot log, the partition table, where the firmware came from and its hash. Notes are what turn a week of poking into something you can build on, and they make every next device faster.

## And practise on the Bench

Some evenings you won't have a board on the desk, or you'll want to try a technique before risking real hardware. The [Getting started](path:getting-started) Path ends with a [Lab on the Bench](lab:blink-serial), where real firmware runs on an emulated board, nothing can break, and Reset puts everything back.
