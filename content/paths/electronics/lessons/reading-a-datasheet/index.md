---
title: How to read a datasheet
summary: Find the datasheet for a part, navigate its standard sections, tell absolute maximum ratings from operating conditions, read pin tables, timing diagrams and command tables, and use them to plan how you'll talk to the chip.
minutes: 25
status: draft
---
## The most useful document you'll read

Once you've read a chip's marking, its **datasheet** tells you everything you need to work with it: its pinout, the voltages it tolerates, how fast it can go, and the exact bytes it expects. Hardware hackers read far more datasheets than any other document, and the skill is mostly about knowing where to look. A 90-page datasheet usually has the three pages you need in predictable places.

## Finding the datasheet

| Source | Good for |
| --- | --- |
| **The manufacturer's site** | The current, complete version, plus errata and application notes |
| **Distributors** (Digi-Key, Mouser, LCSC, Farnell) | Quick lookup by part number; often link the manufacturer's PDF |
| **Part search engines** (Octopart, Findchips) | Finding the manufacturer when you only have a partial marking |
| **Datasheet archives** | Old or discontinued parts |
| **Linux kernel drivers and device trees** | Register maps for SoCs and peripherals whose datasheets are under NDA |
| **Vendor SDKs and reference designs on GitHub** | Pin functions and boot configuration for SoCs without public datasheets |
| **FCC filings** for the device | Internal photos and sometimes block diagrams or schematics |

If the marking is abbreviated (small packages carry codes, not part numbers), search the code together with the package type and the manufacturer's logo. [Identifying components](lesson:pcb-reverse-engineering/identifying-components) covers decoding markings.

For microcontrollers and SoCs there are usually several documents: the **datasheet** (pinout, electrical characteristics, packages), the **reference manual** or **technical reference manual** (every peripheral and register, often over a thousand pages), the **errata** (known silicon bugs) and **application notes**. For hacking, the datasheet gives you pins and voltages; the reference manual gives you debug, boot and memory-protection details.

## The standard sections

Almost every datasheet follows the same order:

| Section | What it tells you | When you need it |
| --- | --- | --- |
| **Features** (page 1) | Headline capabilities: size, speed, voltage range, interfaces | Confirming you've got the right part |
| **Ordering information / part numbering** | What each letter of the part number means: size, voltage, package, temperature range | Decoding a marking exactly |
| **Pin configuration and description** | Package drawings with pin numbers, and a table of each pin's function | Before you connect anything |
| **Block diagram** | How the chip is organised inside | Understanding what it can do |
| **Absolute maximum ratings** | Limits beyond which the chip may be **damaged** | Checking your tools are safe |
| **Recommended operating conditions** | The range where the chip is **guaranteed to work** | Setting voltages and speeds |
| **DC electrical characteristics** | Logic thresholds (VIL, VIH, VOL, VOH), supply currents, leakage | Level shifting, power budgets |
| **AC characteristics and timing** | Maximum clock rates, setup and hold times, timing diagrams | Choosing a safe speed for your tool |
| **Functional description** | How it works: modes, states, protocols | Understanding behaviour |
| **Commands or registers** | Every instruction or register, with bit fields | Talking to the chip |
| **Package information** | Mechanical drawings, dimensions, land pattern | Choosing a clip, socket or adapter |
| **Revision history** | What changed between versions | Spotting why two copies disagree |

## Absolute maximum vs recommended

These two tables are the most misread in any datasheet:

|  | Absolute maximum ratings | Recommended operating conditions |
| --- | --- | --- |
| Meaning | Exceed these and the chip **may be permanently damaged** | Stay within these and the chip is **guaranteed to work as specified** |
| Example (typical 3.3 V SPI flash) | Supply −0.6 V to +4.6 V; any pin −0.6 V to VCC + 0.4 V | Supply 2.7 V to 3.6 V |
| What to do | Never approach them, even briefly | Design and test within them |

Absolute maximum isn't a target: running at 4.5 V won't damage that flash at once, but nothing about its behaviour is promised. And note the "any pin: VCC + 0.4 V" line: it means a 3.3 V tool on an unpowered chip's pin (VCC = 0) exceeds the rating. That's the datasheet's way of telling you about back-powering.

## Pin tables

A pin table gives each pin's number, name, type and function. Read it with the package drawing next to it, and with these conventions in mind:

| Convention | Meaning | Example |
| --- | --- | --- |
| A bar over the name, a leading slash, a trailing #, B or N | **Active low**: the function happens when the pin is low | /CS, CS#, nRESET, RESETB |
| I, O, I/O, OD, P, G | Input, output, bidirectional, open-drain, power, ground | DO is O; SDA is I/O, OD |
| Slashes between names | A pin with several functions | /HOLD or /RESET (IO3) |
| Pin 1 marking | A dot, notch or bevel on the package; in the drawing, a dot or a numbered corner | Count anticlockwise from pin 1, viewed from the top |
| "NC" or "DNU" | Not connected, or do not use | Leave them alone |
| Exposed pad (EP, PAD) | The metal underside of a QFN or DFN | Usually ground; check |

**Worked example: an 8-pin SPI flash.** Most 3.3 V SPI NOR flash chips in SOIC-8 share this pinout:

| Pin | Name | Type | Function |
| --- | --- | --- | --- |
| 1 | /CS | I | Chip select, active low |
| 2 | DO (IO1) | O (I/O in quad mode) | Data out (MISO) |
| 3 | /WP (IO2) | I (I/O in quad mode) | Write protect, active low |
| 4 | GND | G | Ground |
| 5 | DI (IO0) | I (I/O in quad mode) | Data in (MOSI) |
| 6 | CLK | I | Clock |
| 7 | /HOLD or /RESET (IO3) | I (I/O in quad mode) | Pause or reset, active low |
| 8 | VCC | P | Supply, 2.7–3.6 V |

From that table alone you know: pin 1 is chip select and pin 4 is ground (so you can confirm the orientation with continuity), pin 8 is the supply you'll measure for the logic level, and /WP and /HOLD must be held high for normal use, which the board's pull-ups usually do.

## Timing diagrams

A timing diagram shows how signals relate over time. It looks dense, but it follows a few rules:

::figure[A typical SPI flash read: chip select goes low, the controller clocks out command 03h and a 24-bit address on DI, and the chip answers with data on DO. Labelled intervals such as tSLCH are minimum or maximum times listed in the AC characteristics table.]{src="./spi-read-timing.svg" alt="A timing diagram with four rows. /CS falls low before the first clock and stays low throughout. CLK pulses thirty times. DI carries the command 03h for eight clocks, then a 24-bit address for twenty-four clocks, then is undriven. DO is undriven until the address is complete, then carries data bytes 0, 1, 2 and so on. An annotation marks tSLCH, /CS low before the first clock. Another notes data changes on the falling edge and is sampled on the rising edge. Dashed lines mean the line is not driven (high impedance)."}

| Feature | Meaning |
| --- | --- |
| A line high or low | The signal's level |
| Two lines crossing (a "bus" shape) | Data changes here; the value is whatever is written inside |
| A dashed or mid-level line | Not driven: high impedance |
| A labelled arrow between two edges | A timing parameter, looked up in the AC table |
| Shaded or hatched area | "Don't care": any value |

Parameters are usually named for what they measure, such as **tSU** (setup: data must be stable this long before the clock edge), **tH** (hold: and this long after), **tV** (valid: output appears this long after an edge) and **fC** or **fR** (maximum clock frequency). The AC table gives each one's minimum or maximum.

For a hacker, the important number is often the **maximum read frequency** for the command you'll use. Many flash chips accept the basic 03h read only up to about 50 MHz, while Fast Read (0Bh) goes higher. In-circuit, with long clip wires, a much slower clock (1–8 MHz) gives cleaner reads, and the datasheet shows you aren't violating anything by going slow: SPI has no minimum speed.

## Command and register tables

For chips you talk to over a bus, the most valuable page is the **command** or **register** table.

| Command | Code | Address bytes | Dummy bytes | Data |
| --- | --- | --- | --- | --- |
| Read JEDEC ID | 9Fh | 0 | 0 | 3 bytes out: manufacturer, memory type, capacity |
| Read Data | 03h | 3 | 0 | Data out, continuing until /CS rises |
| Fast Read | 0Bh | 3 | 1 | Data out, at higher clock rates |
| Read Status Register-1 | 05h | 0 | 0 | 1 byte out: busy, write-enable and block-protect bits |
| Write Enable | 06h | 0 | 0 | None: allows the next write or erase |
| Page Program | 02h | 3 | 0 | Up to 256 bytes in |
| Sector Erase (4 KB) | 20h | 3 | 0 | None |
| Read SFDP | 5Ah | 3 | 1 | The chip's self-description table |

These codes are common to most SPI NOR flash, which is why one tool (flashrom) can read hundreds of chips. Register tables work the same way: a bit-field diagram for each register, plus a description of each bit. When a chip's status register has **block-protect (BP)** bits set, writes and erases to protected areas are silently ignored; the table tells you which bits and how to clear them (and what pin, such as /WP, can lock them).

The same reading skill applies to I2C devices (a register map and a 7-bit address, often set by address pins), to microcontroller debug registers, and to the boot configuration fuses of SoCs.

## Decoding a part number

The ordering information table turns a marking into a precise part. A flash marked **25Q64JVSIQ**, for example, breaks down into a family (25Q: SPI NOR flash), a density (64: 64 Mbit = 8 MB), a version and voltage code (JV), and package and temperature codes (SI: an 8-pin SOIC, industrial range). Small packages often print only part of it, so match the letters you have against that table.

The density is the number people misread most: flash and EEPROM sizes in part numbers are in **bits**, so **25Q64** is 64 Mbit, or 8 MiB, and an EEPROM marked **24C02** is 2 Kbit, or 256 bytes.

## A routine for a new chip

1. Read the marking; find the datasheet; confirm with the ordering table.
2. Find **pin 1** on the board and in the drawing; note ground and supply pins.
3. Check the **supply voltage** in the recommended conditions and measure it on the board.
4. Check **absolute maximums** for the pins your tool will drive.
5. Find the **interface** section: protocol, mode, maximum speed.
6. Find the **commands or registers** you need, including any that lock or protect.
7. Skim the **errata** and the revision history if the part misbehaves.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Treating absolute maximum as an operating limit | Unreliable behaviour, slow damage | Work within recommended conditions |
| Reading the package drawing from the bottom | Mirrored pinout, wrong connections | Check whether the drawing is "top view" |
| Reading a size in bytes instead of bits | Expecting a 64 MB dump from an 8 MB chip | Divide by 8 |
| Using a datasheet for a similar part | Different voltage or pinout | Match every letter of the part number |
| Missing an active-low marking | Holding a chip in reset or deselected | Look for bars, slashes, # and N |

## Going further

- **flashrom's chip list** and source are a practical index of SPI flash commands and quirks.
- **SparkFun's "How to Read a Datasheet"** is a friendly introduction.
- The [datasheet](term:datasheet) and [JEDEC ID](term:jedec-id) glossary entries.
- Pick the SPI flash on any board you own, find its datasheet, and fill in the routine above before you read it in [Wired interfaces](path:wired-interfaces).

## Recap

- Find datasheets from the manufacturer or distributors; for undocumented SoCs, use kernel drivers, SDKs and FCC filings.
- Datasheets follow a standard order: features, ordering, pins, absolute maximum, recommended conditions, DC and AC characteristics, functional description, commands or registers, packages.
- Absolute maximum means damage; recommended conditions mean guaranteed operation. "VCC + 0.4 V" on any pin is the datasheet warning you about back-powering.
- Pin tables mark active-low signals with bars, slashes, # or N, and pin 1 with a dot or notch.
- Timing diagrams show edges, bus values and named intervals looked up in the AC table; slower than the maximum is fine for SPI.
- Command and register tables give exact bytes; most SPI NOR flash shares the same commands.
- Sizes in part numbers are in bits.
