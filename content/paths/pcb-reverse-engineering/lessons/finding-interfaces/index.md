---
title: Finding the interfaces the factory left
summary: Where consoles, debug ports, programming pads and boot-mode options hide on a board and on its connectors, how to shortlist them quickly, and how to confirm each one.
minutes: 15
status: draft
---
## Every product was debugged once

Before a device shipped, engineers needed a console to watch it boot, a debug port to load firmware, and a way to program its memory and test it on the production line. Those connections are usually still on the board, even when the connector isn't. Finding them is the most valuable thing you'll do in the first hour.

This Lesson is about **where they hide** and how to shortlist candidates. The measurement method for working out exactly which pad is which is in [Identifying unknown pins](lesson:wired-interfaces/identifying-unknown-pins); the protocols themselves are in the [Wired interfaces](lesson:wired-interfaces/uart-consoles) Path.

## What the factory needed, and what it left

| The factory needed | What it leaves on the board |
| --- | --- |
| To watch the board boot and run tests | A **UART console**: 3–4 pads or a small header |
| To load firmware into a blank microcontroller or debug a fault | A **debug port** (SWD or JTAG): 4–10 pads, a 2×5 1.27 mm footprint, or a Tag-Connect footprint |
| To program the flash before or after assembly | **Flash programming pads** wired to the SPI flash's pins, or nothing (the chip was programmed before soldering) |
| To force the processor into a download or recovery mode | **Boot-mode pads or jumpers** (labelled BOOT, MODE, FEL, DL, PROG, or nothing), often pulled up or down by a resistor |
| To test every board automatically | A field of **test points** probed by a bed-of-nails fixture: dozens of round pads, often on the bottom |
| To talk to a radio module | The module's own **UART, SPI or SDIO** lines, and sometimes its own debug pads |

## Where to look on the board

- **Rows of pads or holes** in a line, often 2.54 mm, 2.0 mm or 1.27 mm apart, especially near the board edge or the processor.
- **Unpopulated footprints** for a header or a small connector, sometimes with a silkscreen outline and pin 1 mark.
- **Test points** (`TP` designators, or bare round pads) grouped together. A cluster of four to six near the processor is a strong candidate; a regular grid across the whole board is the test fixture's.
- **Tag-Connect footprints:** a cluster of six or ten small pads with two or three holes beside them, made for a spring-loaded cable with no connector fitted. Almost always a debug or programming port.
- **Labels:** `TX`, `RX`, `GND`, `VCC`, `SWD`, `JTAG`, `DBG`, `PROG`, `BOOT`, `ISP`, or a pin 1 marker on an unexplained footprint.
- **Under shields and stickers.** Pads are sometimes placed under a shield can or a label on purpose.
- **On the radio module.** Wi-Fi and Bluetooth modules often expose their own UART and boot pins on castellated edge pads.
- **Near unpopulated resistors.** An empty 0402 footprint between a processor pin and a pad can be a console the manufacturer disconnected for production by leaving out a 0 Ω link. Bridging it (with a blob of solder or a 0 Ω part) is a common, reversible fix.

## Interfaces on the outside

Some debug access reaches the case, so a device can be serviced without opening it:

| Connector | What it sometimes carries |
| --- | --- |
| USB port, including "charge only" ones | A full USB device (serial gadget, firmware download mode), or the processor's UART on the data pins in a special mode |
| USB-C | Debug accessory mode on the SBU or CC pins, used by some phones and laptops for a console or JTAG |
| Audio or "service" jack | A UART console on the ring and tip, common on some older phones and network gear |
| Ethernet or RJ-45 "console" port | An RS-232 console (with the Cisco-style pinout) on network equipment |
| SD card slot | A boot source: many processors boot from SD if a card is present, bypassing internal flash |
| Pogo pads in the battery compartment | A console or programming port for the factory |

Check the processor's datasheet for its **boot sources**: if it can boot from USB or SD when a pin is set or the internal flash is blank, that's an interface too.

## Shortlisting quickly

Before measuring every pad on the board, rank the candidates:

1. **Pads that trace to the processor's UART or debug pins.** Look up the processor's pinout in its datasheet, find those pins (or their BGA vias) and beep them to nearby pads. A pad connected to a pin named `UART0_TX` or `SWDIO` needs no further guessing.
2. **Groups of 3–5 pads near the processor with a ground among them.**
3. **Labelled or outlined footprints.**
4. **Test-point clusters** in the same area.
5. **Everything else.**

Then apply the method from [Identifying unknown pins](lesson:wired-interfaces/identifying-unknown-pins) to the top of the list: ground and supply first (unpowered), voltages during boot (powered), a capture with a [logic analyzer](term:logic-analyzer), and a tool that speaks the protocol to confirm.

## Boot-mode pins

Boot-mode pins (often called **straps**) are read by the processor at reset and choose where it boots from, or put it into a download mode where it accepts code over USB or UART. They matter because a download mode can let you read or write the flash, or run code, without the firmware's cooperation.

- They're usually a pad or a resistor footprint pulling a processor pin **up or down**. The datasheet lists the strap pins and what each combination selects.
- Common examples: a BOOT button or pad that holds a pin low at power-on (ESP32's GPIO0, STM32's BOOT0, RP2040's QSPI_SS/BOOTSEL), a pair of empty resistor footprints selecting SPI or NAND boot on router SoCs.
- Look for a resistor between a processor pin and ground or supply, with an empty footprint next to it for the opposite resistor: that's a strap the manufacturer can change.

The [Power, clocks and boot straps](lesson:pcb-reverse-engineering/power-clocks-and-straps) Lesson covers these in more detail.

## Confirming a debug port

Debug ports are silent until you talk to them. To test candidates:

- Look for the pull-ups the debug standard expects (SWDIO and TMS are often pulled up; SWCLK and TCK may be pulled down).
- Try the candidate pairs with a [debug probe](term:debug-probe) and [OpenOCD](term:openocd). With few candidates, trying each pairing is quick: a valid debug port IDCODE confirms it.
- For JTAG with many candidates, a pin-scanning tool tries combinations automatically and reports the ones that return a valid chip ID.

A port that answers but refuses to read memory is locked (see [Debug ports: JTAG and SWD](lesson:wired-interfaces/jtag-and-swd)); that's still a finding worth recording, with the protection level it reports.

## A worked example

A Wi-Fi smart plug opens to a single board with a module under a shield and a mains power supply section.

1. **Safety first:** the plug is mains-powered, so it's powered only from a bench supply on its low-voltage side (3.3 V into the module's supply pin, mains disconnected).
2. **Look:** the module (an ESP-family part, from its FCC ID) has castellated pads along one edge. The silkscreen on the main board shows `TX RX IO0 GND 3V3` next to five test pads.
3. **Confirm:** continuity from the `TX` pad to the module's U0TXD pad (in its datasheet); `IO0` reaches GPIO0, a boot strap.
4. **Power and capture:** at 3.3 V, the TX pad flickers; a capture shows 74880 baud boot ROM output, then 115200.
5. **Boot mode:** holding `IO0` to ground during power-on puts the module into its serial download mode, which the vendor's flashing tool talks to over the same UART.

Two interfaces from five pads: a console, and a download mode that reads and writes the module's flash.

## Recording what you find

For each candidate, record: location, pad count and pitch, what it traces to, measurements, what you confirmed, and the logic level. Note the ones you ruled out too, with why: it saves time when you come back.

## Going further

- Read the "boot" or "boot modes" chapter of the processor's datasheet before you look at the board.
- Search for the module or SoC with "UART pinout": common modules are thoroughly documented.

## Recap

- The factory left what it needed: consoles, debug ports, programming pads, boot straps and test points.
- Look for pad rows, empty footprints, Tag-Connect clusters, labels, module edge pads and empty 0 Ω footprints near the processor; check external connectors and boot sources too.
- Shortlist by tracing to the processor's UART and debug pins, then measure with the method from Identifying unknown pins.
- Boot straps choose the boot source and can open a download mode.
- A debug port is confirmed by an IDCODE; one that answers but refuses reads is locked, which is still a finding.
