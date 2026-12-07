---
title: Logic levels and interfacing
summary: What a chip reads as a 0 or a 1 at 5 V, 3.3 V and 1.8 V, push-pull and open-drain outputs, pull-ups and floating pins, how to connect chips and tools that disagree about voltage, and the bus contention that spoils in-circuit reads.
minutes: 20
status: draft
---
## Two chips, one wire

Every interface you'll attach to (UART, SPI, I2C, JTAG, SWD) is a set of wires between chips that have to agree on what a 0 and a 1 look like. When they don't, you get garbage, intermittent errors, or a damaged pin. This Lesson explains what the chips expect and how to bridge them when they differ, which you'll do every time a tool and a target run at different voltages.

## Thresholds, not exact voltages

A digital input doesn't need exactly 0 V or exactly 3.3 V. It reads anything **below VIL** (input low voltage) as 0 and anything **above VIH** (input high voltage) as 1. Between the two is a band where the result isn't guaranteed. An output, in turn, promises to stay below **VOL** when low and above **VOH** when high.

| Symbol | Meaning | Who promises it |
| --- | --- | --- |
| VIL (max) | The highest voltage an input is guaranteed to read as 0 | The receiving chip |
| VIH (min) | The lowest voltage an input is guaranteed to read as 1 | The receiving chip |
| VOL (max) | The highest voltage an output gives when driving 0 | The sending chip |
| VOH (min) | The lowest voltage an output gives when driving 1 | The sending chip |

Two chips work together when **VOH of the sender ≥ VIH of the receiver** and **VOL of the sender ≤ VIL of the receiver**, with some margin (the **noise margin**).

::figure[Input thresholds for the four logic families you'll meet. Each bar runs from 0 V to the family's supply: blue reads 0, orange reads 1, and grey in between is undefined.]{src="./logic-thresholds.svg" alt="A bar chart from 0 to 5 V with four bars. 5 V CMOS: reads 0 below 1.5 V, 1 above 3.5 V. 5 V TTL and HCT: 0 below 0.8 V, 1 above 2.0 V. 3.3 V LVCMOS: 0 below 0.8 V, 1 above 2.0 V. 1.8 V: 0 below 0.63 V, 1 above 1.17 V. Between each pair of thresholds is an undefined band."}

| Family | Supply | VIL max | VIH min | VOL max | VOH min | Typical parts |
| --- | --- | --- | --- | --- | --- | --- |
| 5 V CMOS | 5 V | 1.5 V | 3.5 V | 0.1–0.4 V | 4.4 V or more | 74HC logic, ATmega at 5 V |
| 5 V TTL-compatible | 5 V | 0.8 V | 2.0 V | 0.4–0.5 V | 2.4–2.7 V | 74HCT, older TTL, many 5 V modules |
| 3.3 V LVCMOS / LVTTL | 3.3 V | 0.8 V | 2.0 V | 0.4 V | 2.4 V (often ≈ 3.2 V at light load) | Most microcontrollers, SPI flash, Wi-Fi modules |
| 2.5 V | 2.5 V | 0.7 V | 1.7 V | 0.4 V | 2.0 V | Some Ethernet PHYs, FPGAs |
| 1.8 V | 1.8 V | ≈ 0.63 V (0.35 × VCC) | ≈ 1.17 V (0.65 × VCC) | 0.45 V | ≈ 1.35 V | Newer SoCs, eMMC, some SPI flash, phone chips |

Exact numbers are in each chip's datasheet; these are typical.

### What the table tells you

Reading across the table answers the questions you'll actually have:

| Sender → receiver | Works? | Why |
| --- | --- | --- |
| 3.3 V output → 5 V TTL/HCT input | Yes | 3.3 V is well above VIH of 2.0 V |
| 3.3 V output → 5 V CMOS input | **Not reliably** | 3.3 V is below VIH of 3.5 V: it may read as 1, or not |
| 5 V output → 3.3 V input | **Risk of damage** unless the input is 5 V tolerant | 5 V exceeds the 3.3 V chip's absolute maximum (usually VCC + 0.3 V) |
| 1.8 V output → 3.3 V input | **No** | 1.8 V is below VIH of 2.0 V |
| 3.3 V output → 1.8 V input | **Risk of damage** | 3.3 V exceeds the 1.8 V chip's maximum |

That last pair is the one that catches people: newer routers, phones and cameras increasingly run their consoles and flash at 1.8 V, and a standard 3.3 V USB-serial adapter can damage them.

### Measure first

Before connecting any tool, measure the line's **idle voltage** with a multimeter, referenced to the board's ground:

- An idle UART TX line sits high, so it reads the logic level directly: about 3.3 V, 1.8 V or 5 V.
- A pin with a pull-up reads its pull-up's supply.
- If you're unsure, find the chip's datasheet and look up which supply powers its I/O (often called VDDIO, VCCIO or VIO), then measure that rail.

The [Measure before you connect](lab:measure-before-you-connect) Lab puts this into practice: a thermostat's service header mixes 5 V, 3.3 V and 1.8 V rails with a 1.8 V console, and you have to find out which is which before you connect the UART adapter.

## Push-pull and open-drain outputs

| Output type | High | Low | Used for |
| --- | --- | --- | --- |
| **Push-pull** | The chip drives the line high | The chip drives the line low | UART, SPI, most GPIOs, JTAG and SWD clock |
| **Open-drain** (open-collector) | The chip lets go; a **pull-up resistor** pulls the line high | The chip pulls the line low | I2C, interrupt lines, reset lines, 1-Wire |

Open-drain lines let several chips share one wire safely: any one of them can pull it low, and none can ever fight another by driving it high. That's why I2C works with many devices on two wires, and why it **needs pull-ups**: without them, the line never rises.

### Pull-ups, pull-downs and floating pins

An input connected to nothing **floats**: it picks up noise and reads randomly. Circuits avoid that with pull-up or pull-down resistors, either on the board or inside the chip.

| Resistor | Typical value | Effect |
| --- | --- | --- |
| Strong external pull-up | 1–4.7 kΩ | Fast rising edges on open-drain buses; more current when low |
| Weak external pull-up or pull-down | 10–100 kΩ | Sets a default level on a strap, reset or boot pin |
| Internal pull-up | ≈ 20–100 kΩ | Enabled by firmware; fine for buttons, too weak for fast buses |

This explains two everyday bench puzzles:

- **A logic analyzer shows a UART RX line wandering around** before the device configures it: it's floating until firmware enables the pin.
- **An I2C bus that works with one module but not another**: the second module has no pull-ups and the board relied on them, or both have them and the combined value is too strong.

Pull-up value is a trade-off with speed. An open-drain line rises as the pull-up charges the wire's capacitance, taking roughly **R × C** to get most of the way up. With 4.7 kΩ and 100 pF that's about 0.5 µs, fine for 100 kHz I2C and marginal at 400 kHz; a 10 kΩ pull-up on a long cable can make 400 kHz fail outright.

## Bridging levels

When levels differ, use a level shifter. Which one depends on direction and signal type:

| Method | Direction | Suits | Watch out for |
| --- | --- | --- | --- |
| **Resistor divider** | High to low only | Slow one-way signals, such as a 5 V TX into a 3.3 V RX | Slows edges; one-way; uses power |
| **BSS138 MOSFET with a pull-up on each side** | Both ways | Open-drain buses (I2C); slow GPIOs | Slow rising edges; poor above a few hundred kHz |
| **TXS0108E-style auto-direction shifter** | Both ways | I2C and slow push-pull signals | Weak drive; can misbehave with strong pull-ups or long wires |
| **TXB0108-style auto-direction shifter** | Both ways | Push-pull signals (SPI, UART) | Doesn't work with pull-ups or open-drain lines |
| **Direction-controlled buffer** (74LVC1T45, 74LVC8T245) | One way per pin, chosen by a DIR pin | Fast signals: SPI, JTAG | You must set the direction |
| **74LVC gates with 5 V tolerant inputs** | High to low | Clean down-shifting at speed | Runs at the low-side supply |
| **74HCT gates at 5 V** | 3.3 V to 5 V | Clean up-shifting | Runs at 5 V |

Many tools have a level shifter built in. A **VREF**, **VTref** or **VIO** pin on a debug probe or a multi-protocol tool takes the target's logic level and matches its outputs to it. Connect it to the target's I/O supply (not to the probe's own supply), and the tool adapts. Some USB-serial adapters have a jumper or switch for 5 V, 3.3 V and sometimes 1.8 V; check it every time.

### 5 V tolerant pins

Some 3.3 V chips accept 5 V on certain pins. The datasheet says so explicitly, for example STM32 pin tables mark them **FT** ("five-volt tolerant"). If the datasheet doesn't say a pin is tolerant, assume it isn't. And tolerance applies when the chip is powered: on an unpowered 3.3 V chip, even a tolerant pin may back-power the chip.

## RS-232 is not a logic level

Old equipment, industrial devices and some network gear use **RS-232** serial on a DB9 connector or a header behind a driver chip (MAX232, MAX3232, SP3232). RS-232 swings between about **+3 to +15 V** for a 0 and **−3 to −15 V** for a 1: inverted, and far outside logic levels.

Connecting a logic-level adapter straight to RS-232 can damage the adapter; connecting an RS-232 port straight to a 3.3 V chip will damage the chip. If you see a MAX232-family chip, tap the logic side of it (between the processor and the driver), or use an RS-232 adapter.

## Bus contention

**Contention** is two push-pull outputs driving the same wire to opposite levels. Current flows from one output straight into the other, limited only by their internal resistance: tens of milliamps, hot pins, and a voltage stuck somewhere in the undefined band.

It's what happens when you read a flash chip in-circuit while the board's processor wakes up and drives the same SPI lines, and it's why reads then come back corrupted. It also happens when two tools drive the same line, or when you connect a tool's TX to a device's TX by mistake.

| Sign | Likely cause |
| --- | --- |
| A logic analyzer shows a line sitting at an in-between voltage (an oscilloscope shows it clearly) | Two outputs fighting |
| Reads differ each time | Another master is active on the bus |
| A chip or the tool gets warm | Sustained contention |

The cures: hold the other master in reset, cut or lift its connection, or remove the chip being read. [Dump a router's SPI flash](lab:spi-flash-dump) puts this into practice.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Assuming every console is 3.3 V | Damaging a 1.8 V SoC | Measure TX idle level first |
| Using a TXB0108-style shifter on I2C | The bus locks up or doesn't work | Use a BSS138-style or I2C-specific shifter |
| Leaving a tool's VREF unconnected | The tool's outputs run at the wrong level, or not at all | Connect VREF to the target's I/O supply |
| Tapping an RS-232 DB9 with a logic adapter | Damaged adapter | Use an RS-232 adapter, or tap the logic side of the driver |
| No pull-ups on an I2C bus | Nothing works, lines stay low | Fit 2.2–4.7 kΩ pull-ups to the bus supply |

## Going further

- **TI's "Logic Guide"** and **Nexperia's level-shifting application notes** cover every family and shifter in depth.
- **NXP's I2C specification (UM10204)** has the rise-time and pull-up calculations.
- Practise: with a logic analyzer and a breadboard, run I2C with 10 kΩ and 2.2 kΩ pull-ups at 400 kHz, and compare the edges on an oscilloscope.

## Recap

- Inputs read below VIL as 0 and above VIH as 1; outputs promise VOL and VOH. A link works when VOH ≥ VIH and VOL ≤ VIL with margin.
- 3.3 V can drive 5 V TTL inputs but not 5 V CMOS reliably; 5 V into 3.3 V, or 3.3 V into 1.8 V, risks damage. Measure idle levels before connecting.
- Push-pull outputs drive both ways; open-drain outputs only pull low and need pull-ups, which is how I2C shares a wire.
- Choose a level shifter by direction and signal type; use a tool's VREF pin when it has one.
- RS-232 is ±3–15 V and inverted: tap the logic side of its driver chip.
- Contention, two outputs fighting, is why in-circuit reads fail when the processor wakes: hold it in reset.
