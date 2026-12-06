---
title: Reading a board
summary: How to orient yourself on an unfamiliar board, what its silkscreen and markings tell you, and how to record what you see before you touch anything.
minutes: 8
status: draft
---
## Before you start

Open the device with it unplugged, and photograph everything before you change anything: both sides of the board, each connector, how the cables run. Photos taken square-on in good light are your map for the rest of the work; you'll zoom into them far more often than you look at the board itself.

## What a board is made of

A printed circuit board is layers of copper separated by fibreglass:

- **Traces** are the copper lines that connect parts. Most boards have them on both outer surfaces; many have more layers inside that you can't see.
- **Vias** are small plated holes that carry a trace from one layer to another.
- **Pads** are exposed copper where a part's pins are soldered, or where a probe or connector was meant to touch.
- **Solder mask** is the coloured coating (usually green) over the copper; **silkscreen** is the white printing on top.

Hold the board up to a bright light. On a two-layer board you'll see traces on both sides through the fibreglass; on a four-layer or more you'll see solid areas (internal power and ground planes) blocking the light.

## Reading the silkscreen

The printing is for the people who built and repaired the board, and it helps you just as much:

- **Reference designators** name each part: `R` resistor, `C` capacitor, `L` inductor, `D` diode, `Q` transistor, `U` integrated circuit, `Y` or `X` crystal, `J` or `P` connector, `TP` test point, `SW` switch, `FB` ferrite bead. `U1` is usually the main processor.
- **Pin 1 markers:** a dot, a notch or a triangle on each chip's outline and connector.
- **Labels on pads and connectors:** `TX`, `RX`, `GND`, `3V3`, `SWDIO`, `SWCLK`, `TDI`. Sometimes the factory left you a map.
- **Board name and revision**, such as `MAIN_V1.3 2024-05`. Searching for it occasionally finds schematics, teardown photos or the FCC filing with internal photos.

## Zones on a board

Most boards group parts by job, and learning the zones speeds everything up:

- **Power input and regulation:** the connector, a fuse, large capacitors, inductors, and regulator chips.
- **The processor** and, close to it, its crystal, its memory (flash, RAM) and lots of small decoupling capacitors.
- **Radios:** a metal shield can, an antenna trace or connector, a module with its own markings.
- **Interfaces to the outside:** USB, Ethernet with its magnetics, buttons, displays.
- **Unpopulated footprints:** empty pads for a connector or a chip that wasn't fitted. These are often debug headers or options used only in development.

## Recording what you find

Keep notes as you go, keyed to your photos: each designator, its marking, what you think it is, and how sure you are. A rough sketch of the zones is enough at this stage. The next Lessons fill it in.

## Recap

- Photograph both sides before touching anything; work from the photos.
- Boards are layers of copper: traces, vias, pads, mask and silkscreen.
- Reference designators, pin 1 markers and pad labels tell you a lot for free.
- Boards fall into zones: power, processor and memory, radio, external interfaces, and unpopulated footprints worth a closer look.
