---
title: The first hour with an unknown board
summary: A practical order of work for the first hour with a device you've just opened, from photographs to a short list of places to attack.
status: draft
cover: ./cover.svg
coverAlt: A circuit board seen from above with four areas circled and numbered in the order to look at them, processor, memory, pads and power
related:
  - lesson:pcb-reverse-engineering/reading-a-board
  - lesson:pcb-reverse-engineering/identifying-components
  - lesson:pcb-reverse-engineering/finding-interfaces
  - lesson:pcb-reverse-engineering/from-board-to-attack-plan
  - term:reference-designator
  - term:test-pad
---
You've got the case open. It's tempting to grab the soldering iron, or to start Googling every chip. An hour spent in the right order pays back for the rest of the project. Here's the order that works.

## Minutes 0–10: photographs

Unplugged, before you change anything: both sides of the board, square-on, in good even light, plus close-ups of every chip marking and connector. Photograph how cables are routed before you unplug them. These photos are what you'll actually work from; zooming into a photo is easier on the eyes than leaning over the bench.

## Minutes 10–25: identify what matters

Find the processor first: usually the biggest chip, with a crystal beside it and [reference designator](term:reference-designator) U1. Then look around it for:

- **Memory:** an eight-legged chip nearby is very often SPI flash; a wide 48-leg chip is parallel NAND; a BGA beside a large processor may be eMMC or RAM.
- **Small eight-pin parts that aren't memory:** possibly a secure element.
- **Radios:** a shielded can or a module with an antenna.

Read each marking with light raking across it, and search the part number with its package. Note what each is and how sure you are. Ignore resistors and capacitors for now.

## Minutes 25–40: find the factory's doors

Look for what the factory left: rows of pads, empty header footprints, groups of [test pads](term:test-pad), and silkscreen labels like `TX`, `RX`, `GND`, `SWD`. A row of four pads near the processor is a classic serial console. Mark ground with your meter's continuity mode, then power up and look for a pad whose voltage flickers during boot: that's likely the console's TX.

## Minutes 40–50: check the voltages

Find the regulators and measure their outputs. Note which rail feeds which chip. This tells you whether to use 3.3 V or 1.8 V adapters on each interface, and saves you from damaging something on the first connection.

## Minutes 50–60: write the plan

Sketch a block diagram: processor, memory, radios, the buses between them, and the pads you found. Then list ways in, cheapest first:

1. The serial console, if you found one.
2. A debug port, if one seems to be there.
3. Reading the flash in circuit with a clip.
4. Sniffing buses between chips.
5. Removing a chip, only if the others fail.

Start with the first one tomorrow, and read every memory before you change anything.
