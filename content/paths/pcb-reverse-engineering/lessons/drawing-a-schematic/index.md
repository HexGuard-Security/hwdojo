---
title: Drawing a schematic
summary: When a partial schematic is worth drawing, how to build one incrementally from your net table, how datasheet reference designs fill the gaps, the conventions that keep it readable, and which tools to use.
minutes: 13
status: draft
---
## Why draw one

The net table from [Tracing connections](lesson:pcb-reverse-engineering/tracing-connections) answers specific questions. Sometimes you need more: to understand how a security chip is wired to the processor, to explain a finding in a report, or to work out whether cutting one trace disables a protection. A **schematic** shows the circuit's logic, rather than its physical layout, so a reader can follow it at a glance.

You rarely need the whole board. Draw the part that answers your question: the processor's connections to its flash and EEPROM, the debug header, the reset and strap circuits, the path from a sensor to the processor.

## Three approaches

| Approach | How it works | Good for |
| --- | --- | --- |
| **Incremental** | Start at one chip, add each connection you trace, one net at a time | Small, focused questions; boards you're learning as you go |
| **Block-based** | First draw the board as blocks (power, processor, memory, radio, I/O) with the buses between them; then fill in only the blocks you care about | Getting an overview fast; reports |
| **Reference-based** | Start from the datasheet's **reference design** or an evaluation board's schematic for the main chips, then check the board against it and note the differences | Boards built around common SoCs and modules, which usually follow the reference closely |

In practice you combine them: a block diagram for the whole board, the reference design for the processor's surroundings, and incremental tracing where the board differs from the reference. Differences from the reference are often the interesting part: a missing pull-up, a debug header left off, a write-protect pin tied differently.

## A worked example

Question: "Can the firmware write-protect its settings EEPROM?"

1. **Start at the EEPROM** (U5, a 24C02). Its datasheet gives the pinout: A0–A2 on pins 1–3, GND pin 4, SDA 5, SCL 6, WP 7, VCC 8.
2. **Trace each pin** with continuity and resistance, and record the nets: pins 1–4 to ground; pin 8 to the 3.3 V rail; pin 5 to the microcontroller's pin 17 and through R7 (4.7 kΩ) to 3.3 V; pin 6 to pin 16 and through R8 to 3.3 V; pin 7 to ground.
3. **Look up the microcontroller's pins 17 and 16**: PB7 and PB6, whose alternate function is I2C1 SDA and SCL.
4. **Draw it:**

::figure[The traced EEPROM circuit. WP goes straight to ground, so no software can write-protect the chip.]{src="./eeprom-schematic.svg" alt="A schematic. U1, a microcontroller, connects its PB7/SDA (pin 17) and PB6/SCL (pin 16) to SDA (pin 5) and SCL (pin 6) of U5, a 24C02 EEPROM, through nets labelled I2C_SDA and I2C_SCL. Each line has a 4.7 kΩ pull-up resistor, R7 and R8, to the 3V3 rail. U5's VCC (pin 8) goes to 3V3; its WP (pin 7) and A0–A2 and GND (pins 1–4) go to ground. A note says WP tied to ground means the EEPROM is always writable."}

The answer is visible at once: WP is hard-wired to ground, so the EEPROM is always writable, and its address is 0x50 (A0–A2 low).

## Conventions that keep it readable

- **Signals flow left to right**: inputs and the processor on the left, outputs and peripherals on the right.
- **Power at the top, ground at the bottom**, using power and ground symbols instead of drawing every supply wire.
- **Net labels instead of long wires.** Two wires with the same label (`I2C_SDA`) are connected; this keeps the drawing uncluttered.
- **Name nets by function**, using datasheet names where you know them (`SWDIO`, `FLASH_CS`, `nRESET`), and keep the same names as your net table and photo annotations.
- **Draw chips as boxes with pin numbers and names**, grouped by function rather than physical position.
- **Keep the designators from the board** (U5, R7) so anyone can find the part.
- **Mark uncertainty.** A dashed line or a "?" for a connection you inferred but couldn't measure, and a note for parts you couldn't identify. A schematic that hides its guesses is worse than none.
- **Note values** of resistors and capacitors where they matter (pull-ups, strap resistors, series resistors).

## Tools

| Tool | Notes |
| --- | --- |
| Paper and pencil | Fastest for a first sketch while tracing |
| KiCad (free, open source) | A full schematic editor with large symbol libraries; produces clean, shareable drawings and PDFs |
| Online diagram tools | Quick block diagrams; less suited to detailed schematics |
| Your photo editor | Annotating photos with net names, side by side with the schematic |

KiCad is worth learning if you'll do this often: draw the chips once as symbols (or find them in its libraries), and the drawing stays tidy as it grows.

## Handling the hard parts

- **Unknown chips:** draw a box with the designator, the marking, the package and the pins you've traced. Name pins by what they connect to until you know better.
- **Inner layers:** connections you can't see are still measurable with continuity. Where you can't reach a net at all (a BGA ball with a blind via), mark it as unknown.
- **Many identical circuits:** draw one and note "same for channels 2 to 8".
- **Refine as you go:** a schematic is a working document. Date it, and update it when you learn something new.

## Going further

- Download the reference schematic of a common module or SoC evaluation board (many vendors publish them) and compare it with a real product built on the same chip.
- Practise reading schematics on open-hardware projects before drawing your own.

## Recap

- Draw only the part of the circuit that answers your question.
- Combine a block diagram, the datasheet's reference design, and incremental tracing; differences from the reference are often the findings.
- Flow left to right, power up and ground down, label nets by function, keep board designators, and mark what you guessed.
- KiCad gives clean, shareable drawings; paper is fine for the first sketch.
