---
title: Reading a board
summary: How to prepare and photograph an unfamiliar board, what its layers, silkscreen and markings tell you, how to find its zones, and how to look up what others have already learned about it.
minutes: 16
status: draft
---
## Before you start

Everything in this Path starts the same way: a device you own, opened, with its main board in front of you. Before touching anything with a probe:

1. **Unplug it and remove batteries.** Large capacitors in power supplies can hold a charge for minutes; mains-powered devices can be dangerous inside even when unplugged. If the device plugs into the wall directly (a smart plug, a mains-powered hub), keep your hands off the high-voltage side altogether and look for the low-voltage logic board.
2. **Note how it came apart.** Photograph each stage of disassembly, keep screws in labelled cups, and note any cables and their orientation. Hidden clips and screws under labels or rubber feet are common.
3. **Photograph both sides of the board** before you touch it: straight on, evenly lit, in focus, at the highest resolution you have. Take close-ups of every chip's markings too.

Work from your photos afterwards. You can zoom, rotate and annotate them, and you won't wear out the board handling it.

### Photographs that are actually useful

| Problem | Fix |
| --- | --- |
| Glare hides markings | Light from two sides at a low angle, or use a diffuser (paper over the light); turn off the camera flash |
| Laser-etched markings invisible | Tilt the light until the etching catches it; a raking light from one side helps most |
| Blurry close-ups | Use the phone's macro mode or a clip-on macro lens; brace the phone on something |
| Board looks different in each photo | Keep the same orientation and scale; put a ruler or coin in one shot for scale |
| Can't match top and bottom | Mirror the bottom photo horizontally so holes and vias line up with the top |

A cheap USB microscope or a magnifying lamp helps with tiny markings, but a recent phone camera gets you a long way.

## What a board is made of

A printed circuit board (PCB) is layers of copper separated by fibreglass (FR-4):

- **Traces** are the copper lines that connect parts. Most boards have them on both outer surfaces; many have more layers inside that you can't see.
- **Planes** are large copper areas, usually ground or a supply voltage, filling a whole inner layer or the spaces between traces.
- **Vias** are small plated holes that carry a trace from one layer to another.
- **Pads** are exposed copper where a part's pins are soldered, or where a probe or connector was meant to touch.
- **Solder mask** is the coloured coating (usually green, sometimes black, blue or red) over the copper; **silkscreen** is the printing on top.

### How many layers?

| Layers | Typical in | What it means for you |
| --- | --- | --- |
| 1 | Cheap power supplies, toys, LED drivers | Every trace is visible on one side |
| 2 | Simple microcontroller devices, many smart plugs and sensors | Traces on both sides; vias link them; you can trace almost everything |
| 4 | Most routers, cameras, IoT hubs | Two hidden inner layers, usually ground and power planes, sometimes signals |
| 6 or more | Phones, devices with BGA processors and DDR memory | Many signals hidden inside; trace only what reaches the surface |

Ways to tell:

- **Hold it up to a bright light.** A two-layer board shows traces on both sides through the fibreglass; inner planes block the light.
- **Look at the board edge** with a magnifier: copper layers sometimes show as thin lines.
- **Look at vias.** Lots of vias, especially vias that seem to go nowhere on either side, mean inner layers.
- **BGA chips** (with balls underneath) almost always mean four or more layers, because their inner balls can't be reached any other way.

## Reading the silkscreen

The printing is for the people who built and repaired the board, and it helps you just as much.

**Reference designators** name each part. They follow a convention, so you can classify parts before you've read a single marking:

| Prefix | Part | Prefix | Part |
| --- | --- | --- | --- |
| R | Resistor | U, IC | Integrated circuit (chip) |
| RN, RA | Resistor network | Q | Transistor |
| C | Capacitor | D, LED | Diode, LED |
| L | Inductor | ZD | Zener diode |
| FB | Ferrite bead | Y, X, XTAL | Crystal |
| F | Fuse | J, P, CN, CON | Connector |
| SW, K | Switch, relay | TP | Test point |
| T | Transformer | ANT, E | Antenna |
| BT, BAT | Battery | JP | Jumper |

`U1` is usually the main processor, and designators are often numbered around the board in order, so `U2`, `U3` sit near `U1`.

**Other things the silkscreen tells you:**

- **Pin 1 markers:** a dot, a notch, a triangle or a thicker outline corner on each chip and connector. A square pad among round ones also marks pin 1.
- **Labels on pads and connectors:** `TX`, `RX`, `GND`, `3V3`, `VCC`, `SWDIO`, `SWCLK`, `TDI`, `BOOT`, `RST`. Sometimes the factory left you a map.
- **Polarity marks** on capacitors and diodes, and `+` and `−` at power inputs.
- **The board name and revision**, such as `MAIN_V1.3 2024-05`, and sometimes a manufacturer's logo or a date code.
- **Factory marks:** a UL file number (beginning with E), flammability ratings such as 94V-0, and fiducials (small round copper dots used to align pick-and-place machines).

Some manufacturers remove the silkscreen on production boards to save cost or deter copying. The pads and designators are still in the design, just not printed; you'll rely more on the parts and traces.

## Zones on a board

Most boards group parts by job, because that's how engineers lay them out: power parts together, the processor surrounded by its memory, radios fenced off, connectors at the edges. Learning the zones speeds everything up.

::figure[A typical device board divided into zones. Debug pads and empty footprints are often in a corner near the processor.]{src="./board-zones.svg" alt="A stylised green circuit board with five dashed zones: Power (jack, fuse, regulators) at top left; Processor and memory (an SoC labelled U1 with RAM, flash and a crystal next to it) in the centre; Radio (a shield can and antenna) at top right; Unpopulated (four test pads TP1 to TP4) at bottom left; External interfaces (USB, Ethernet and magnetics, buttons, LEDs) along the bottom."}

| Zone | Look for | Why it matters |
| --- | --- | --- |
| Power input and regulation | Connector, fuse, large capacitors, inductors (often grey or black blocks), regulator chips | Tells you the voltages, where to power the board, and which rail feeds the processor |
| Processor and memory | The largest chip, a crystal next to it, flash and RAM within a couple of centimetres, many tiny capacitors around it | The target of most attacks: firmware storage, debug pins |
| Radios | Metal shield cans, antenna traces or connectors, a separate module with an FCC ID | Another processor that may have its own firmware and debug port |
| External interfaces | USB, Ethernet jacks with magnetics, buttons, displays, sensors | How the device talks to the world, and sometimes extra buses |
| Unpopulated footprints | Empty pads for a connector or a chip, rows of test points | Often debug headers or development-only options |

Shield cans can usually be lifted off with care (some are two parts: a frame soldered down and a lid that clips on). Photograph what's under them.

## Looking it up before you go further

Someone may have done the work already. Before measuring anything, spend ten minutes searching:

- **FCC ID.** Devices sold in the United States carry one (on the label, sometimes only in the settings screen). The FCC's equipment authorization database has external and often **internal photos**, test reports listing radio chips and sometimes block diagrams. Similar databases exist for other countries' certifications.
- **The board name and revision**, in quotes, together with the product name.
- **Teardown sites, forums and the OpenWrt wiki** for routers and many networking devices.
- **The chips' part numbers**, once you've read them: their datasheets come next.

## Recording what you find

Keep notes as you go, keyed to your photos. A table is enough:

| Designator | Marking | Package | What I think it is | Confidence |
| --- | --- | --- | --- | --- |
| U1 | MT7621AT | BGA | Main SoC | Datasheet found |
| U3 | W25Q128JVSQ | SOIC-8 | 16 MB SPI flash | Datasheet found |
| U5 | 24C02N | SOIC-8 | 256-byte I2C EEPROM | Likely |
| J4 | (empty, 4 pads) | 2.54 mm | Possible UART | To measure |

Mark the photos too: a copy with labels drawn on it is the most useful page you'll have. The next Lessons fill in each row.

## Going further

- Find the FCC ID of a device you own and look up its internal photos before you open it; compare them with what you find.
- Look at a few open-hardware boards (with published schematics) next to their photos: learning what a regulator circuit or a crystal looks like is faster when you can check your answer.

## Recap

- Unplug, note how it came apart, and photograph both sides before touching anything; work from the photos.
- Boards are layers of copper: traces, planes, vias, pads, mask and silkscreen. Light, edges, vias and BGA parts tell you the layer count.
- Reference designators, pin 1 markers and pad labels tell you a lot for free.
- Boards fall into zones: power, processor and memory, radios, external interfaces, and unpopulated footprints worth a closer look.
- Search the FCC ID, board name and forums before you measure; record each part in a table as you go.
