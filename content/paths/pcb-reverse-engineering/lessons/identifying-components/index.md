---
title: Identifying components
summary: How to tell packages apart, turn a chip's markings into a datasheet, and recognise the parts that matter for an attack.
minutes: 9
status: draft
---
## You don't need to identify everything

A typical board has hundreds of parts. Most are resistors and capacitors that you'll never need to know individually. What matters is the handful that store data, run code or expose an interface. This Lesson is about finding those quickly.

## Packages: the shape tells you a lot

A chip's package is its body and how its pins leave it. Common ones:

| Package | Looks like | Often holds |
| --- | --- | --- |
| SOIC-8 / SOP-8 | Small body, four legs each side | [SPI flash](term:spi-flash), [EEPROM](term:eeprom) |
| WSON-8 / DFN-8 | Same size, no legs, pads underneath | SPI flash, secure elements |
| TSSOP | Thin, many fine legs on two sides | Logic, small memories, interface chips |
| QFN | Square, no legs, pads around the edge and one big pad underneath | Microcontrollers, radio chips |
| QFP / LQFP | Square with legs on all four sides | Microcontrollers |
| BGA | Square with no visible connections; balls underneath | Processors, RAM, [eMMC](term:emmc) |
| TSOP-48 | Wide, flat, 24 legs on each long side | Parallel [NAND flash](term:nand-flash) |
| SOT-23 | Tiny, three to six legs | Transistors, regulators, small sensors |

Package alone narrows things down: an eight-legged chip near the processor is very often its flash.

## Turning markings into a datasheet

Chips are printed with a part number, often shortened, plus a date and lot code. To identify one:

1. **Photograph the marking** at an angle with light raking across it; laser-etched text shows up much better that way.
2. **Separate the lines.** One line is usually the part number; others are the date code (`2321` for week 21 of 2023) and lot codes. A manufacturer logo may sit beside them.
3. **Search the part number** with the package type, such as "25Q64 SOIC8". Distributor sites and datasheet archives index millions of parts.
4. **Small parts use codes.** Tiny SOT-23 parts carry two- or three-character codes instead of part numbers. Search "SMD code" plus the code and package to find candidates, then confirm by how it's wired.
5. **Read the datasheet's pinout** and the first page's summary. That's usually all you need: what it is, its voltage, and where its pins go.

If the marking is ground off or blank, the package, its neighbours and what it connects to still identify its role.

## The parts that matter

- **The processor:** usually the largest chip, with a crystal next to it. Its datasheet tells you its debug interface, its boot options and its protection features.
- **Memory:** flash beside the processor (eight-pin SPI, TSOP NAND or BGA eMMC), small EEPROMs holding settings and keys, RAM chips beside larger processors.
- **Security chips:** small eight-pin parts that aren't memory, often secure elements or authentication chips.
- **Radio modules:** usually under a shield, with their own marking and an FCC ID you can look up.
- **Regulators:** tell you each part's supply voltage, which tells you the [logic level](term:logic-level) to use on its pins.
- **Interface chips:** USB-to-serial bridges, Ethernet PHYs and RS-485 transceivers reveal which external ports are live.

## Recap

- Focus on the few parts that store data, run code or expose an interface.
- The package narrows the role; the marking, searched with the package, gives the datasheet.
- Raking light reads etched markings; SMD codes identify tiny parts.
- The processor, memory, security chips, radios, regulators and interface chips are the ones that matter.
