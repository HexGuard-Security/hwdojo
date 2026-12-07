---
title: Identifying components
summary: How to tell packages apart, read passive codes and chip markings, turn a marking into a datasheet, and recognise the parts that matter for an attack, even when the markings are gone.
minutes: 18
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

::figure[Common packages, drawn roughly to their relative shapes. Pin 1 is marked with a dot or notch on most of them.]{src="./packages.svg" alt="Eight package outlines: SOIC-8 with four legs on each of two sides; WSON-8 with pads at the edges and nothing sticking out; QFN with small pads on all four edges; LQFP with legs on all four sides; BGA seen from below, a grid of balls; TSOP-48 with 24 fine legs on each long side; SOT-23 with three legs; and a tiny two-ended 0603 passive part."}

Package alone narrows things down: an eight-legged chip near the processor is very often its flash. Size matters too: SOIC-8 comes in a narrow (150 mil, about 3.9 mm) and a wide (208 mil, about 5.3 mm) body, and larger SPI flash chips (128 Mbit and up) often use the wide one or a 16-pin SOIC. Your test clip has to match.

## Passive parts

You'll rarely need to identify passives individually, but reading them quickly helps when you're working out a circuit: a pull-up resistor, a filter, a voltage divider.

**Sizes** are given as a four-digit code (imperial, in hundredths of an inch):

| Code | Size (mm) | Notes |
| --- | --- | --- |
| 1206 | 3.2 × 1.6 | Easy to solder by hand |
| 0805 | 2.0 × 1.25 | Common on older and hobby boards |
| 0603 | 1.6 × 0.8 | Very common |
| 0402 | 1.0 × 0.5 | Common on dense boards; hard to probe |
| 0201 | 0.6 × 0.3 | Phones and modules |

**Resistors** are usually black with a printed code (0402 and smaller are often unmarked):

| Code style | Example | Value |
| --- | --- | --- |
| 3 digits: two figures and a multiplier | `103` | 10 × 10³ = 10 kΩ |
| 3 digits | `472` | 4.7 kΩ |
| 4 digits: three figures and a multiplier | `1002` | 100 × 10² = 10 kΩ |
| R marks the decimal point | `4R7` | 4.7 Ω |
| Zero | `0` or `000` | 0 Ω: a jumper link |
| EIA-96: two digits and a letter | `01C` | 100 × 100 = 10 kΩ (look up the code in an EIA-96 table) |

When in doubt, measure the resistor with the board unpowered, remembering that other parts in parallel can make it read low.

**Capacitors** are usually beige, brown or grey and unmarked. Large values are electrolytic or tantalum (tantalum are often yellow or black blocks with a stripe marking the positive end). **Inductors** look like small grey or black blocks, often near regulators, sometimes marked with a value such as `4R7` (4.7 µH). **Ferrite beads** look like resistors or capacitors but are marked FB.

**A 0 Ω resistor or an empty footprint** between a processor pin and a pad is a classic sign of an option the manufacturer can switch on or off in production, sometimes a debug or console connection.

## Small semiconductors and SMD codes

Diodes, transistors, small regulators and sensors in SOT-23, SOD-323 and similar packages carry two- or three-character **marking codes** instead of part numbers. The same code means different parts from different makers, so:

1. Note the code and the package exactly (SOT-23, SOT-23-5, SOT-323…).
2. Search an SMD code database or "SMD code" plus the code and package.
3. Pick the candidate whose pinout matches how the part is wired: a regulator has input, output and ground, and capacitors on its input and output; a transistor drives an LED or a relay.

## Reading a chip's marking

A chip's top usually carries three kinds of information:

```
  ● winbond               ← manufacturer logo (or name)
    25Q128JVSQ            ← part number, sometimes shortened
    2321                  ← date code: year 2023, week 21
    ABC1234XY             ← lot or trace code
```

Not every maker uses that order, and some print only a shortened part number (`25Q128JVSQ` for the W25Q128JVSIQ). The part number itself is structured: for this flash, `25Q` is the family, `128` the size in megabits, `JV` the generation, `S` the package (SOIC 208 mil), `I` the temperature range, `Q` an option. The datasheet's **ordering information** page decodes every letter, which matters when the voltage or package differs between variants.

## Turning markings into a datasheet

Chips are printed with a part number, often shortened, plus a date and lot code. To identify one:

1. **Photograph the marking** at an angle with light raking across it; laser-etched text shows up much better that way.
2. **Separate the lines.** One line is usually the part number; others are the date code (`2321` for week 21 of 2023) and lot codes. A manufacturer logo may sit beside them.
3. **Search the part number** with the package type, such as "25Q64 SOIC8". Distributor sites and datasheet archives index millions of parts.
4. **Small parts use codes.** Tiny SOT-23 parts carry two- or three-character codes instead of part numbers. Search "SMD code" plus the code and package to find candidates, then confirm by how it's wired.
5. **Read the datasheet's pinout** and the first page's summary. That's usually all you need: what it is, its voltage, and where its pins go.

### Common chips by role

You'll start to recognise the families. A few you'll meet often:

| Role | Common families and markings |
| --- | --- |
| Router and camera SoCs | MediaTek MT76xx/MT79xx, Qualcomm (QCA, IPQ), Realtek RTL8xxx, Broadcom BCM, Ingenic T-series, HiSilicon Hi35xx, Rockchip RK |
| Microcontrollers | STM32, nRF52, ESP32 and ESP8266, RP2040, ATmega and ATSAM, PIC, GD32 (STM32-compatible) |
| SPI NOR flash | W25Q, MX25L/MX25U, GD25Q, EN25Q, IS25LP, XM25, BY25Q |
| NAND and eMMC | TSOP-48 from Micron, Kioxia, Samsung; eMMC in BGA-153 marked with KLM (Samsung), THGB (Kioxia), SDIN (SanDisk) |
| EEPROM | 24C02, 24LC256, AT24C, M24C, BR24 (I2C); 93C46 (Microwire); 25LC (SPI) |
| Secure elements | ATECC608, SE050, OPTIGA Trust, A71CH |
| USB-to-serial bridges | CH340, CP2102, FT232, PL2303 |
| Ethernet PHYs and switches | RTL8201, KSZ8081, LAN8720, AR8035, RTL8367 |

## When the markings are gone

Some manufacturers sand off or laser-blank markings, or print house numbers that only mean something to them. You can still work out what a part is:

- **Package and pin count** narrow it to a family: an 8-pin SOIC next to a processor is almost always flash or an EEPROM.
- **Which pins go where:** trace power and ground pins (see the next Lesson) and compare with standard pinouts. Pin 8 VCC and pin 4 GND fits SPI flash and 24-series EEPROMs.
- **Ask it.** With a programmer, an SPI flash answers its JEDEC ID; an I2C EEPROM answers at 0x50. A chip that answers a standard command identifies itself, marking or not.
- **Watch it work.** A logic analyzer on its pins during boot shows the protocol it speaks.
- **Look at another unit.** Different production batches of the same product sometimes use differently marked or unmarked parts.

## A worked example

A smart camera's main board has, near its large BGA chip, an 8-pin SOIC, a 5-pin SOT-23 and a 4-pin crystal can:

1. The BGA reads `T31X` with an Ingenic logo: a camera SoC. Its datasheet (or a product brief, for some SoCs) says it boots from SPI NOR and has a UART console.
2. The SOIC reads `XM25QH64C`, `2219`: searching gives XMC's 64 Mbit (8 MiB) SPI NOR flash, from week 19 of 2022. That's the firmware.
3. The SOT-23-5 carries only a four-character code; a code search gives several candidates, one of them a 3.3 V LDO regulator. Its pins (input from the 5 V rail, output to the flash's VCC) confirm it: the flash runs at 3.3 V.
4. The crystal reads `24.000`: a 24 MHz clock for the SoC.

Four parts, and the attack surface is clear: a 3.3 V SPI flash to read, and a console to find.

## The parts that matter

- **The processor:** usually the largest chip, with a crystal next to it. Its datasheet tells you its debug interface, its boot options and its protection features.
- **Memory:** flash beside the processor (eight-pin SPI, TSOP NAND or BGA eMMC), small EEPROMs holding settings and keys, RAM chips beside larger processors.
- **Security chips:** small eight-pin parts that aren't memory, often secure elements or authentication chips.
- **Radio modules:** usually under a shield, with their own marking and an FCC ID you can look up.
- **Regulators:** tell you each part's supply voltage, which tells you the [logic level](term:logic-level) to use on its pins.
- **Interface chips:** USB-to-serial bridges, Ethernet PHYs and RS-485 transceivers reveal which external ports are live.

## Going further

- Keep a personal list of the parts you identify, with photos: you'll see the same ones again and again.
- Browse a distributor's catalogue filtered by package (for example, all SOIC-8 memory) to learn what's common.

## Recap

- Focus on the few parts that store data, run code or expose an interface.
- The package narrows the role; the marking, searched with the package, gives the datasheet.
- Raking light reads etched markings; SMD codes identify tiny parts.
- The processor, memory, security chips, radios, regulators and interface chips are the ones that matter.
- Resistor codes are figures and a multiplier (103 = 10 kΩ); a 0 Ω link or empty footprint can be a production option.
- A marking has a logo, a part number, a date code and a lot; the datasheet's ordering page decodes the part number.
- Without markings, use package, pinout, standard commands and captures to identify a part.
