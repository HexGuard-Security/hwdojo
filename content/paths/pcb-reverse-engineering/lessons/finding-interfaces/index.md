---
title: Finding the interfaces the factory left
summary: How to spot candidate headers and pads, tell UART, SPI, I2C and debug signals apart with a multimeter and a logic analyzer, and confirm what you've found.
minutes: 9
status: draft
---
## Every product was debugged once

Before a device shipped, engineers needed a console to watch it boot, a debug port to load firmware, and a way to program its memory on the production line. Those connections are usually still on the board, even when the connector isn't. Finding them is the most valuable thing you'll do in the first hour.

## Where to look

- **Rows of pads or holes** in a line, often 2.54 mm or 1.27 mm apart, especially near the board edge or the processor.
- **Unpopulated footprints** for a header or a small connector.
- **Test points** (`TP` designators, or bare round pads) grouped together.
- **Labels:** `TX`, `RX`, `GND`, `VCC`, `SWD`, `JTAG`, `DBG`, `PROG`, or a pin 1 marker on an unexplained footprint.
- **A row of four pads** near the processor is a classic serial console. A row of five to ten near it is often a debug port.

## First measurements, board unpowered

1. Find **ground** with continuity to a known ground point.
2. Find **power**: a pad that measures a few hundred ohms or less to the supply rail, and later reads a steady 3.3 V or 1.8 V when powered.
3. **Trace the rest** to the processor's pins where you can, and look those pins up in its datasheet. A pad connected to a pin named `UART0_TX` or `SWDIO` needs no further guessing.

## Measurements with power on

When you can't trace to the processor, watch the pads with power applied:

- **Meter in DC voltage mode**, black probe on ground:
  - A steady supply voltage: power, or an idle line held high.
  - A voltage that **flickers during boot** and settles high: very likely a UART TX line sending the boot log.
  - Near zero all the time: ground, an unused line, or a line idle low.
- A **[logic analyzer](term:logic-analyzer)** across the remaining pads while the device boots shows you the activity itself:
  - Bursts of irregular pulses with no separate clock: **[UART](term:uart)**. Measure the shortest pulse to get the [baud rate](term:baud-rate).
  - A clock line plus data lines that change in step, and one line that goes low around each burst: **[SPI](term:spi)**, with that line as [chip select](term:chip-select).
  - Two lines, both idle high, with a start condition and nine-clock bytes: **[I2C](term:i2c)**.
  - Nothing at all, but pulled-up lines next to a ground: possibly an idle **[SWD](term:swd)** or **[JTAG](term:jtag)** port, which only moves when a probe talks to it.

## Confirming a debug port

Debug ports are silent until you talk to them. To test candidates:

- Look for the pull-ups the debug standard expects (SWDIO and TMS are often pulled up; SWCLK and TCK may be pulled down).
- Try the candidate pairs with a [debug probe](term:debug-probe) and [OpenOCD](term:openocd). With few candidates, trying each pairing is quick.
- For JTAG with many candidates, a pin-scanning tool tries combinations automatically and reports the ones that return a valid chip ID.

## Recap

- Factory consoles, debug ports and programming pads usually stay on the board.
- Look for rows of pads, empty footprints, test points and labels near the processor.
- Find ground and power first; trace to the processor's pins where you can.
- A flickering line at boot is likely UART TX; a logic analyzer tells UART, SPI and I2C apart; silent pulled-up pads may be a debug port, confirmed with a probe.
