---
title: Components on a board
summary: Identify the passive parts that fill a board, decode resistor, capacitor and inductor markings, read reference designators and polarity marks, and recognise the zero-ohm links and empty footprints that hide a device's options.
minutes: 20
status: draft
---
## Most of a board is passives

Open any device and most of the parts are small, two-ended and unremarkable: resistors, capacitors, inductors, ferrite beads and diodes. They're not where the secrets are, but they tell you a lot. A pair of resistors near a header suggests a serial console; a footprint with no part on it suggests a feature the factory turned off; a zero-ohm link next to the flash chip might select its write protection.

This Lesson shows you how to identify those parts, read their markings, and work out what they're for.

## Reference designators

The letters printed next to each part on the silkscreen say what kind of part it is. They're the fastest way to orient yourself:

| Designator | Part | Notes |
| --- | --- | --- |
| R | Resistor | RN or RA for a resistor network (several in one package) |
| C | Capacitor | CE sometimes for electrolytic |
| L | Inductor | Near regulators (power) or radios (RF matching) |
| FB, B, L | Ferrite bead | Look like resistors; filter noise on supply lines |
| D | Diode | Also TVS diodes near connectors |
| LED, D | Light-emitting diode |  |
| Q | Transistor | BJTs and MOSFETs |
| U, IC | Integrated circuit | Processors, memories, regulators |
| Y, X | Crystal or oscillator |  |
| J, P, CN, CON | Connector or header | J is common for headers you can use |
| SW, S | Switch or button |  |
| F | Fuse | Often near the power input |
| TP | Test point | Pads for factory testing; often the most useful thing on the board |
| JP | Jumper | Solder bridges or pin headers that select options |

The numbers usually run across the board in groups: R1–R40 near the processor, R100–R140 near the radio. Numbers that are missing from a sequence often belong to parts that weren't fitted.

## Resistors

Surface-mount resistors are small black rectangles with metal ends. Larger ones carry a printed code; 0402 and smaller usually carry none.

::figure[The four marking schemes you'll see on surface-mount resistors, and a zero-ohm link. Capacitors are usually unmarked.]{src="./smd-codes.svg" alt="Five black surface-mount resistors with codes. 103 is three digits: 10 times 10 to the 3, 10 kΩ, 5% tolerance. 4701 is four digits: 470 times 10 to the 1, 4.7 kΩ, 1%. 01C is EIA-96: code 01 means 100 and C means times 100, so 10 kΩ, 1%. 4R7 uses R as the decimal point: 4.7 Ω, and R010 is 0.01 Ω, a shunt. A resistor marked 0 is a zero-ohm link, a jumper used as an option. A tan ceramic capacitor is usually unmarked, so measure it. Capacitor codes on larger parts read in picofarads: 104 is 100 nF and 475 is 4.7 µF."}

| Scheme | Example | How to read it | Value |
| --- | --- | --- | --- |
| 3 digits (usually 5%) | 472 | Two digits, then the number of zeros | 47 × 10² = 4.7 kΩ |
| 4 digits (usually 1%) | 1002 | Three digits, then the number of zeros | 100 × 10² = 10 kΩ |
| EIA-96 (1%, small parts) | 01C | A two-digit code from a table (01 = 100 … 96 = 976), then a letter multiplier | 100 × 100 = 10 kΩ |
| R as decimal point | 4R7, R100 | The R is where the decimal point goes | 4.7 Ω, 0.1 Ω |
| Zero ohms | 0, 00, 000 | A plain link | 0 Ω |

EIA-96 multiplier letters: **Z** ×0.001, **Y** or **R** ×0.01, **X** or **S** ×0.1, **A** ×1, **B** ×10, **C** ×100, **D** ×1,000, **E** ×10,000, **F** ×100,000. Look the two-digit code up in an EIA-96 table: 01 is 100, 30 is 200, 68 is 487, 96 is 976.

Through-hole resistors use **colour bands**: black 0, brown 1, red 2, orange 3, yellow 4, green 5, blue 6, violet 7, grey 8, white 9. On a four-band resistor, the first two bands are digits and the third is the number of zeros, so yellow-violet-red is 47 × 100 = 4.7 kΩ; a gold fourth band means 5%.

### Common values and what they suggest

| Value | Where it usually is | What it suggests |
| --- | --- | --- |
| 22–100 Ω, in series with a signal | Between a chip and a connector or another chip | A series termination resistor on a fast or external line (SPI clock, UART to a header, USB) |
| 1–10 kΩ from a signal to the supply | Next to a bus or a reset pin | A pull-up (I2C, reset, open-drain lines) |
| 10–100 kΩ to ground or supply on one pin | Near the processor | A strap or a default level for a boot-mode or configuration pin |
| A pair to ground and supply forming a divider | Near a regulator's FB pin or an ADC | A regulator setting or a voltage measurement |
| 0.01–0.5 Ω, often larger packages | In a supply line | A current-sense shunt |
| 0 Ω | Anywhere | A link, often an option, a debugging aid or a board-variant setting |

## Zero-ohm links and empty footprints

A **zero-ohm resistor** is a wire in a resistor's shape. Manufacturers use them because a pick-and-place machine can fit or omit them, so one board design serves several products. That makes them interesting:

- A 0 Ω link in series with a UART TX line may be **omitted on production units**, cutting the console off at the header. Bridging the empty footprint restores it.
- A pair of footprints where only one is fitted is often a **selector**: a strap pulled high or low, a chip's address, a flash chip's write-protect pin tied one way or the other.
- An **empty footprint** labelled R or JP next to a test header is a hint the factory had a reason to connect something there.

Before you bridge anything, work out what it connects with continuity, and record the board's original state with a photo. Changing straps can change how a device boots; that's sometimes the point, but do it deliberately.

## Capacitors

| Type | Looks like | Polarised? | Typical values and use |
| --- | --- | --- | --- |
| **Ceramic (MLCC)** | Tan, grey or brown rectangle, metal ends, usually unmarked | No | 10 pF–100 µF; decoupling (100 nF next to every chip supply pin), filtering, timing |
| **Tantalum** | Yellow, orange or black block with a **bar marking the + end** | Yes | 1–470 µF; bulk storage on supply rails |
| **Aluminium electrolytic** | Silver can with a **coloured stripe or a dark segment marking the − side** | Yes | 10–2,200 µF; power input and output filtering |
| **Polymer** | Can or block, marked with value and voltage | Yes | Low-noise bulk storage near processors |
| **Film** | Box, through-hole | No | Mains filtering (X and Y capacitors) |

Watch the polarity convention: on a **tantalum**, the bar marks the **positive** end; on an **electrolytic** can, the stripe marks the **negative** end. Reversed polarised capacitors can fail violently, which matters when you replace one or power a board backwards.

Codes on larger capacitors are in **picofarads**, read like resistor codes: **104** is 10 × 10⁴ pF = 100 nF; **475** is 4.7 µF; **226** is 22 µF. Electrolytics and tantalums usually print the value and voltage directly (for example, 100 µF 16 V, or 107C for 100 µF 16 V on some tantalums).

Ceramic dielectric codes matter when you replace one: **C0G/NP0** is stable and used for small values (timing, crystal loads); **X7R** and **X5R** are general purpose; **Y5V** loses most of its capacitance with temperature and voltage.

### What capacitors tell you

- **A small capacitor at every supply pin of a chip** is decoupling: it marks the chip's supply pins, which helps when you're working out its pinout.
- **Two small capacitors (10–33 pF) on either side of a crystal** to ground are its load capacitors.
- **Big capacitors at the power input** mark where power enters, and where you might power the board from.
- **A capacitor from a reset pin to ground**, with a pull-up, makes a power-on reset delay.

## Inductors and ferrite beads

**Inductors** store energy in a magnetic field. On boards they appear in two places:

- **Power inductors**: grey or black blocks, a few millimetres across, next to a switching regulator. Marked like resistors in microhenries: **4R7** is 4.7 µH, **100** is 10 µH, **101** is 100 µH. An inductor means a switching regulator is nearby.
- **RF inductors**: tiny parts near an antenna or radio chip, part of its matching network. Don't disturb them.

**Ferrite beads** look like resistors (often black or grey, usually unmarked) and sit in series with supply lines to block high-frequency noise. They read close to 0 Ω on a multimeter, so continuity beeps straight through them. That's worth knowing when you trace power: a "direct" connection may run through a ferrite bead.

## Measuring unmarked parts

| Part | How to identify it in-circuit | How to measure it properly |
| --- | --- | --- |
| Unmarked resistor | Black body; a resistance reading that doesn't change over a few seconds | Lift one end, or find the same part in a schematic or BOM |
| Unmarked ceramic capacitor | Tan or grey body; a reading that climbs as the meter charges it | Remove it and use a capacitance meter or an LCR tweezer |
| Ferrite bead | Near 0 Ω, in a supply line | Treat as a filter, not a link |
| Inductor | Near 0 Ω, next to a regulator | Value is printed, or matched to the regulator's datasheet |

An inexpensive **LCR tweezer** or component tester identifies and measures removed two-pin parts in a second. On the board, the surroundings usually tell you more than the reading does.

## Polarity and pin 1

Mistakes with orientation are the commonest reason a replaced part doesn't work, and the commonest reason a test clip goes on backwards:

| Part | Orientation mark |
| --- | --- |
| Diode, LED | A line or bar marks the **cathode**; the footprint often has a line or a square pad on that side |
| Tantalum capacitor | Bar marks **positive** |
| Electrolytic capacitor | Stripe or dark segment marks **negative** |
| ICs | A dot, notch or bevelled edge marks pin 1; on the silkscreen a dot, a triangle or a "1" |
| Connectors | A triangle, a "1" or a square pad marks pin 1 |

The **square pad** convention is the most reliable one when the silkscreen is missing: on most boards, pin 1 of a connector or through-hole chip has a square pad and the rest are round.

## What good looks like

When you've got a board's passives under control, you can:

- point to each chip's decoupling capacitors and use them to find its supply pins;
- name each resistor near a header as a series resistor, pull-up or strap, and say why it's there;
- list the empty footprints and zero-ohm links near interesting chips, with what each would connect;
- read a regulator's inductor and feedback resistors and say what rail it makes.

## Going further

- **EIA-96 code tables** are printed in every resistor manufacturer's catalogue; keep one on your phone.
- **Manufacturer marking-code lookups** (search the code plus the package, such as "SOT-23 marking A7") identify the tiny 3-pin parts; there's more in [Identifying components](lesson:pcb-reverse-engineering/identifying-components).
- The [reference designator](term:reference-designator) glossary entry has more on how boards are labelled.

## Recap

- Reference designators (R, C, L, FB, D, Q, U, Y, J, TP, JP) tell you a part's type at a glance; gaps in their numbering point to parts that weren't fitted.
- SMD resistor codes come in four schemes: 3-digit, 4-digit, EIA-96 and R-as-decimal-point. Capacitor and inductor codes read the same way, in picofarads and microhenries.
- Zero-ohm links and empty footprints are a board's options; they can cut off or restore a console, set straps or enable write protection.
- Small capacitors mark supply pins, two tiny ones flank a crystal, and big ones mark where power comes in.
- Inductors sit next to switching regulators; ferrite beads look like resistors and read as 0 Ω.
- Tantalum bars mark +, electrolytic stripes mark −, diode bars mark the cathode, and square pads usually mark pin 1.
