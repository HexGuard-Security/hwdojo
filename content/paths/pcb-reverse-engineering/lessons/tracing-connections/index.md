---
title: Tracing connections
summary: Following traces by eye and through vias, reading what a trace's shape says about its signal, using continuity, resistance and diode modes on an unpowered board, reaching BGA pins, and recording what connects to what.
minutes: 16
status: draft
---
## What you're trying to learn

Identifying a flash chip tells you what it is. Tracing tells you how it's used: which processor pins drive it, whether its write-protect pin is tied off, whether a test point on the far side of the board reaches its data line. You trace to **answer specific questions**, not to redraw the whole board. (When you do want the whole circuit, the [Drawing a schematic](lesson:pcb-reverse-engineering/drawing-a-schematic) Lesson covers it.)

Write the question down first: "Which pads on J4 reach the processor's SWD pins?" is a ten-minute job; "trace the board" never ends.

## Reading traces by eye

On the outer layers you can often follow a trace straight from pin to pin. Work from **high-resolution photos**, zoomed in, rather than squinting at the board. Then:

- Put the photos of both sides **mirrored and overlaid** in an image editor, with the bottom layer half transparent. A via on the top lines up with the same via on the bottom, so you can follow a trace that changes sides.
- Traces disappear into vias and reappear elsewhere. Note each via you follow, so you don't lose your place.
- On boards with inner layers some connections are invisible. That's what the meter is for.

A trace's **shape** also says what it carries:

::figure[What trace shapes tell you. Wide traces carry power; paired traces carry fast differential signals; wiggles equalise lengths for memory buses; vias move a trace between layers.]{src="./trace-features.svg" alt="Four panels of copper traces on a green board. Power trace: one wide, short trace. Differential pair: two thin traces running side by side, with a third separate trace. Length matching: traces with serpentine wiggles. Via and test pad: a trace ending in a via, a dashed inner-layer segment, another via, and a larger round test pad."}

| Feature | Usually means |
| --- | --- |
| Wide trace or copper pour | Power or ground |
| Two thin traces running together, evenly spaced, equal length | A differential pair: USB D+/D−, Ethernet, HDMI, MIPI, PCIe |
| Serpentine wiggles | Length matching for a fast parallel bus, usually DDR RAM or fast flash |
| Thin trace with a small resistor in line near the processor | A data or clock line with a series termination resistor (often 22–33 Ω) |
| Trace ending at a round pad with nothing soldered | A test point, used by the factory's test fixture |
| Many vias in a ring around a chip or along an edge | Ground stitching or shielding, not signals |
| Grid of vias under and around a BGA | The BGA's fan-out: each via usually carries one ball's signal to another layer |

## Tools for tracing

| Tool | Use |
| --- | --- |
| Multimeter with continuity and diode modes | The basic tool; a fast-responding beeper saves time |
| Fine-tipped probes (or sewing needles taped to probes) | Touching 0402 parts, fine-pitch legs and small vias |
| Probe hooks and mini-grabbers | Holding onto a leg while you probe elsewhere |
| A probe holder with articulated arms | Hands-free probing of pads and vias |
| Magnifier or USB microscope | Seeing fine traces and where they meet pins |
| Bright light behind the board | Showing traces on thin, two-layer boards |
| Image editor with layers | Overlaying mirrored top and bottom photos |

## Continuity, resistance and diode modes

Your [multimeter](term:multimeter)'s [continuity](term:continuity) mode beeps when two points are connected. With the board **unpowered** (never measure resistance or continuity on a powered board):

1. Put one probe on the pin you care about, such as a flash chip's data pin.
2. Touch the other probe to candidates: a test pad, a header pin, a pin on the processor.
3. A beep means a direct connection. Silence means no direct path.

Some readings need care:

- **Through a resistor:** a series resistor of tens of ohms beeps on some meters and not others. Switch to resistance mode; a low value means a connection through a small resistor, which is common on data lines.
- **Ground and power:** every ground pin beeps to every other, and a power rail with large capacitors may beep briefly as they charge. Find a known ground (a connector shield, a large copper area, the negative side of the supply) and mark which pads are ground before anything else.
- **Pull-ups:** a resistance of a few kilohms to the supply rail tells you it's a [pull-up](term:pull-up-resistor), typical of [I2C](term:i2c) lines, reset lines and open-drain signals.
- **Diode mode:** with the red probe on ground and the black on a pad, a reading of roughly 0.3–0.7 V means the pad reaches a chip pin (through that pin's protection diode). An open reading means it reaches nothing. This finds live pads quickly, and the exact value is like a fingerprint: pads reaching pins of the same chip often read alike.

| Reading between two points | Means |
| --- | --- |
| Beep, under 1 Ω | Same net: a direct connection |
| 10–100 Ω | Probably through a series resistor or ferrite bead |
| 1–100 kΩ to a supply rail | A pull-up (or to ground, a pull-down) |
| Slowly rising resistance | Charging a capacitor: a power net, or a line with a filter capacitor |
| Open | No direct connection |

## Reaching BGA pins

You can't touch a BGA's balls, but you can usually touch their signals:

1. Get the chip's **ballout** (pin map) from its datasheet: a grid with letters for rows and numbers for columns (A1 in the corner marked on the package).
2. Most balls connect to a via just next to them, in the fan-out grid. Mirror the ballout and the vias line up on the bottom of the board under the chip.
3. Find the signal you want (for example the UART TX ball or the SWD pins) and its via, then trace or beep from there to pads elsewhere.
4. Under the chip, on the other side, there are often small test pads or capacitors connected to those vias, which are easier to probe.

## Answering useful questions

- **Is this header connected to the processor's debug pins?** Look up the processor's pinout, then beep each header pin against the debug pins (or their vias).
- **What is the flash's write-protect pin tied to?** If WP# goes straight to the supply, the hardware write-protect is permanently off. If it goes to ground, the chip can lock its protection settings (with the status register's SRP bit) so that software can't change them. If it goes to a processor pin, the firmware controls it.
- **Does the flash share its pins with anything else?** If the processor is still connected, reading the flash in circuit may need the processor held in reset; find the processor's reset pin and where it goes.
- **Where does this test pad go?** Beep it against nearby chip pins until you hit one, then look that pin up.
- **Which regulator feeds which chip?** Beep each regulator's output to chips' VCC pins: this tells you each chip's voltage, and therefore the logic level of its pins.

## A worked example

Question: "Is the 4-pad footprint J4 on the bottom of the board the processor's SWD port?"

1. **Ground first:** pad 4 beeps to the USB connector's shield. Pad 4 is GND.
2. **Diode mode:** pads 1, 2 and 3 all read about 0.55 V from ground. All three reach chip pins.
3. **The processor's datasheet** says SWDIO is pin 34 and SWCLK pin 37 on its QFN package. Counting from pin 1 (marked by the dot), beep pin 34: it beeps to J4 pad 2. Pin 37 reaches pad 3, through a resistor: 33 Ω in resistance mode.
4. **Pad 1** reads a short to the 3.3 V regulator's output: VCC.

J4 is SWD: VCC, SWDIO, SWCLK, GND. Fifteen minutes, and nothing powered.

## Recording what you find

Record connections as **nets**: a name and the points it joins. A table is enough:

| Net | Connects | Notes |
| --- | --- | --- |
| GND | J4.4, U3.4, USB shield |  |
| 3V3 | U7 output, U3.8, J4.1 | 3.3 V regulator |
| SWDIO | U1.34, J4.2 |  |
| SWCLK | U1.37 → R12 (33 Ω) → J4.3 | Series resistor |
| FLASH_WP | U3.3, R15 (10 kΩ) to 3V3 | Pulled high: hardware write-protect off |

Annotate the photos with the same names. When you later draw a schematic or write a report, the net table is your source.

## Going further

- Practise on a cheap two-layer board where you can see every trace, then check your result against its published schematic if there is one.
- Learn to read a datasheet's ballout and package drawing; they make BGA work routine.

## Recap

- Trace to answer specific questions about how parts connect; write the question down first.
- Follow outer traces in mirrored, overlaid photos; note each via. Trace shapes reveal power, differential pairs and memory buses.
- On an unpowered board, continuity finds direct connections, resistance mode reveals series resistors and pull-ups, and diode mode finds pads that reach chip pins.
- BGA signals are reachable through their fan-out vias, using the datasheet's ballout.
- Record connections as nets in a table, and use the same names on your photos.
