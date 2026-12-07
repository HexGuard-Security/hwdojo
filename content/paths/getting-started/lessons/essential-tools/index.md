---
title: The essential toolkit
summary: Match each core hardware hacking tool to the job it does, and plan a starter kit that grows with your projects.
minutes: 5
status: published
---
## Tools follow the method

In [the first Lesson](lesson:getting-started/what-is-hardware-hacking) you met the five phases of hardware hacking: reconnaissance, identification, access, exploitation and documentation. Each phase leans on a different group of tools. Thinking of tools by the job they do, rather than by brand, will help you buy the right thing and reach for the right thing at the bench.

| Phase | Questions you ask | Tools that answer them |
| --- | --- | --- |
| Reconnaissance | What is already public? | A computer, FCC filings, manuals |
| Identification | What is on this board? | Magnifier, microscope, multimeter |
| Access | Which pin is which? | Multimeter, logic analyzer |
| Access | How do I talk to it? | Serial adapter, debug probe |
| Access | Can I read the memory? | Flash programmer, test clips |
| Exploitation | Can I attach a wire here? | Soldering iron, hot air |
| Exploitation | Can I read or change the flash? | Flash programmer, debug probe |
| Exploitation | What does the firmware do? | A computer and software tools |
| Documentation | Can I repeat this? | Camera, lab notebook |

## Measurement tools

**Multimeter.** The tool you will use most. It measures voltage, resistance and continuity, so it tells you which pad is ground, which is power, and whether a pin looks like it is carrying data. An auto-ranging meter with a fast, audible continuity beep is worth having. [Measuring with a multimeter](lesson:getting-started/measuring-with-a-multimeter) is all about using one.

**Logic analyzer.** A multimeter shows one value at a time. A logic analyzer records many digital signals over time and shows them as a timeline of highs and lows. Software can then decode the timeline into bytes, so you can read a serial console or watch a processor talk to its flash. Small USB analyzers with eight channels are inexpensive and good enough for most beginner work.

**Oscilloscope.** A scope shows the true analog shape of a signal: its exact voltage, noise, ringing and slow edges. You need one when a signal looks wrong on the logic analyzer and you want to know why, or for advanced topics such as power analysis. It is not a first purchase.

## Interface tools

**USB-to-serial (UART) adapter.** Lets your computer send and receive on a device's serial console. It is the single most useful interface tool, because so many devices leave a console reachable. Choose one that supports the logic voltage of your targets, usually 3.3 V, and ideally 1.8 V as well.

**Debug probe.** JTAG and SWD are the ports engineers use to halt a processor, read its memory and load new code. A debug probe connects your computer to them, and open-source software such as OpenOCD drives it. Probes range from cheap clones to professional units.

**Flash programmer and test clips.** Many devices keep their firmware in a small external flash chip, often in an eight-pin package. A programmer can read that chip directly, either after you remove it or in place using a clip that grips its pins. Be careful with cheap programmers: some drive 5 V signals even when the chip runs at 3.3 V, so check the signal levels before you connect.

**Multi-protocol tools.** Some devices combine serial, SPI, I²C and other protocols behind one USB connection and a text menu. They are handy for exploring an unknown chip, though a dedicated tool is often faster once you know what you need.

## Modification tools

**Soldering iron.** You will solder header pins onto debug pads, attach thin wires to test points, and occasionally remove a part. A temperature-controlled iron with interchangeable tips is the right first choice. [Soldering basics](lesson:getting-started/soldering-basics) covers technique.

**Hot air rework station.** Blows controlled hot air to melt all the joints of a surface-mount chip at once so you can lift it, for example to read a flash chip off the board. It is an intermediate tool. Learn to use the iron well first.

**Consumables.** Solder, flux, desoldering braid, isopropyl alcohol for cleaning, and Kapton tape to protect nearby parts from heat.

## Hand tools

- **Precision screwdrivers** with a wide range of bits. Many products use security screws such as pin-in Torx or tri-wing heads, so get a set that includes them.
- **Plastic spudgers and opening picks** to pop snap-fit cases without scarring them.
- **Fine tweezers** for placing small parts and holding wires while you solder.
- **Flush cutters** for trimming leads and wires.
- **Jumper wires, test hooks and probe clips** to connect your tools to pins and pads without holding them by hand.

## Practice targets

You learn fastest on hardware you are allowed to break. Good options:

- **Development boards** such as an Arduino Uno, a Raspberry Pi Pico or an ESP32 board. They are cheap, documented, and let you write your own firmware to attack.
- **Old consumer devices**: routers, cameras, set-top boxes. Second-hand units are cheap and usually have exactly the leftover debug ports hwdojo teaches you to find. Wipe any personal data you discover.
- **Purpose-built practice boards** designed with deliberate vulnerabilities, which some security groups and projects publish.

## Software

Most hardware tools are built for Linux first, so a Linux machine or virtual machine makes life easier, though Windows and macOS work for most tasks. The core set:

- A **serial terminal**, such as `screen`, `picocom` or PuTTY, for consoles.
- **sigrok and PulseView**, open-source software for logic analyzers, with protocol decoders.
- **flashrom** for reading and writing flash chips through many programmers.
- **OpenOCD** for JTAG and SWD debug probes.
- **binwalk** for finding file systems and compressed data inside firmware images.
- **Ghidra**, a free reverse engineering suite, for reading compiled code.

## Building a kit in stages

Buy tools when a project needs them, and favour versatile tools over specialised ones.

1. **Starter (tens to low hundreds of US dollars):** multimeter, serial adapter, small logic analyzer, temperature-controlled iron and consumables, hand tools, jumper wires, and a development board or two.
2. **Intermediate:** a debug probe, a flash programmer with clips, a bench power supply, a USB microscope, and a hot air station.
3. **Advanced (into the thousands):** an oscilloscope, a higher-end logic analyzer, and specialised tools for radio, RFID or fault injection, covered in later Paths.

You do not need any of it for hwdojo's Labs. The Bench gives you emulated Tools, such as a UART adapter, a multimeter and an SWD probe, that behave like the real ones. Real tools become important when you start working on real devices.

## The software toolkit

Almost everything you need is free:

| Tool | Use | Covered in |
| --- | --- | --- |
| A terminal program (picocom, screen, tio, PuTTY) | Serial consoles | [Wired interfaces](lesson:wired-interfaces/uart-consoles) |
| PulseView / sigrok, or your analyzer's software | Logic captures and protocol decoding | [Logic analyzers and serial adapters](lesson:getting-started/logic-analyzers-and-adapters) |
| flashrom | Reading and writing SPI flash | SPI and flash chips |
| OpenOCD, GDB | Debug probes | [Debug ports](lesson:wired-interfaces/jtag-and-swd) |
| binwalk, unblob, unsquashfs | Unpacking firmware | Firmware analysis |
| Ghidra | Disassembly and decompiling | Firmware reverse engineering |
| Wireshark | Network, USB, BLE and CAN captures | Several Paths |
| An SDR receiver program, rtl_433, URH | Radio | Wireless basics |
| Python | Scripts for everything else | Throughout |

A Linux machine (or a virtual machine) runs all of them; most also run on macOS and Windows.

## Recap

- Choose tools by the job they do: measuring, interfacing, modifying or analysing.
- A multimeter, a serial adapter and a small logic analyzer cover most beginner access work.
- Check signal voltages on adapters and programmers before connecting them to a target.
- Build your kit in stages, starting with versatile tools and practice targets you are allowed to break.
- Nearly all the software is free: terminal, PulseView, flashrom, OpenOCD, binwalk, Ghidra, Wireshark, SDR tools and Python.
