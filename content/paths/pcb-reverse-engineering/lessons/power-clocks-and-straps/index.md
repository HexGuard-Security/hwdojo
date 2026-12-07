---
title: Power, clocks and boot straps
summary: Read a board's power tree and measure its rails, power a board safely from a bench supply, recognise crystals and what their frequencies say, and find the reset and boot-mode circuits that decide how a processor starts.
minutes: 15
status: draft
---
## The parts nobody looks at

Power supplies, crystals and reset circuits are the least glamorous parts of a board, and the ones beginners skip. They're worth ten minutes, because they answer practical questions:

- **What voltage is each chip running at?** That's the logic level for every pin you'll probe, and the voltage your tools must match.
- **Where can I power the board from my bench supply**, without its case, battery or mains section?
- **How do I hold the processor still** while I read its flash in-circuit?
- **How does the processor decide where to boot from**, and can I change that?

::figure[The supporting circuits around a processor: regulators make its supply rails, a crystal sets its clock, a reset circuit starts it, and strap resistors choose its boot mode.]{src="./power-clock-reset.svg" alt="A block diagram. An input (5 V or 12 V jack, USB or battery) feeds two regulators, one making a 3.3 V rail for I/O and one a 1.1 V rail for the core, both going to the processor's VDDIO and VCORE pins. A 24 MHz crystal connects to XTAL_IN and XTAL_OUT. A reset circuit with a button to ground connects to nRESET. A strap resistor, 10 kΩ to ground with an empty footprint to 3.3 V, connects to BOOT0."}

## The power tree

A device takes one input (a 5 V or 12 V adapter, USB, a battery, or mains through a built-in supply) and turns it into several **rails**, one per voltage the chips need:

| Rail | Usually feeds |
| --- | --- |
| 12 V, 5 V | Input; motors, relays, USB ports, LED backlights |
| 3.3 V | I/O of most processors, flash, EEPROMs, sensors, Wi-Fi modules |
| 2.5 V | Some Ethernet PHYs, older FPGAs |
| 1.8 V | I/O of newer SoCs, some flash and eMMC, DDR-related circuits |
| 1.5 V, 1.35 V, 1.2 V, 1.1 V | DDR3, DDR3L, DDR4 and LPDDR memory |
| 1.2 V to 0.8 V | Processor cores |

Two kinds of regulator make them:

| Type | Recognise it by | Notes |
| --- | --- | --- |
| **Linear regulator (LDO)** | A small 3–5 pin part (SOT-23, SOT-223, DFN) with capacitors on input and output, and **no inductor** | Simple and quiet; wastes power as heat; common for low-current rails |
| **Switching regulator (buck)** | A chip next to an **inductor** (a grey or black block, often marked with a value like 2R2 or 4R7) and larger capacitors | Efficient; used for core and memory rails and anything high-current |
| **PMIC** (power management IC) | One larger chip with several inductors around it | Makes many rails at once; common in phones, tablets and SoC boards; often configured over I2C |

To map the power tree: find the input connector, follow its wide traces to the first regulators, then use continuity (unpowered) from each regulator's output to chips' supply pins. Datasheets name supply pins VCC, VDD, VDDIO, AVDD (analog), VCORE and so on.

### Measuring rails

With the board powered and the multimeter in DC volts, black probe on ground:

- Measure each regulator's output (the large capacitor next to it is an easy place to touch).
- Note which rails come up at power-on and which only appear later: some boards switch rails on in sequence, or only power the radio when it's needed.
- A rail that's present but low (3.0 V on a 3.3 V rail) points to an overloaded supply, often a sign that something you've connected is drawing current.

## Powering a board from the bench

Often you want the board running outside its case: without its battery, without its mains supply, or with only part of it powered.

1. **Find the right input.** The safest point is the device's own low-voltage input (the 5 V or 12 V adapter connector, or the battery terminals). For mains-powered devices, find the low-voltage output of the internal power supply and power the logic board there instead, with the mains section disconnected entirely.
2. **Set the voltage**, then **set a current limit** on your bench supply: a little above what the device should draw (for a small IoT device, start at 200–500 mA). If something is wrong, the supply limits the damage.
3. **Connect ground first**, then the supply, then switch on and watch the current.
4. **Read the current.** A device that boots draws a changing current; one stuck at the current limit has a short or a reversed connection: switch off and check.

A bench supply's current display is a useful instrument in itself: the current rises when the radio transmits, the processor wakes or the flash is written, so you can see a device's activity without probing anything.

## Clocks and crystals

Every processor needs a clock. Most use a **crystal**: a small metal can or ceramic package with two or four pads, next to the processor, often with two tiny capacitors. Some boards use an **oscillator** instead: a four-pin package with its own power that outputs a clock signal directly.

The frequency is usually printed on it (`24.000`, `25.000`, `40.000`, `32.768`), and it says something about the chip it feeds:

| Frequency | Typical use |
| --- | --- |
| 32.768 kHz | Real-time clock (keeping time while asleep) |
| 8, 12, 16 MHz | Microcontrollers; 12 MHz is common for USB-capable ones and the RP2040 |
| 24 MHz | Many SoCs, cameras, USB controllers |
| 25 MHz | Ethernet PHYs and switches |
| 26 MHz, 40 MHz | Wi-Fi and Bluetooth chips (ESP32 uses 40 MHz) |
| 19.2, 38.4 MHz | Phone and tablet SoCs, cellular modems |

So a 25 MHz crystal next to a small chip near the Ethernet jack confirms that chip is the PHY; a 40 MHz crystal under a shield points to a Wi-Fi chip.

Clocks also matter later: a processor's clock is one of the inputs that fault injection research manipulates, and clock frequency sets the timing of everything you'll capture with a logic analyzer.

## Reset

The processor's reset pin (often `nRESET`, `RST`, `NRST`, `RESETB`; the n or B means active low) holds it stopped while it's low. A board drives it with:

- an **RC circuit** (a resistor to the supply and a capacitor to ground), which holds reset low for a moment at power-on;
- a **supervisor chip**, a tiny 3-pin part that holds reset until the supply is stable, and pulls it again if the supply dips;
- often a **reset button** to ground, and sometimes a reset line from another chip (a PMIC or a watchdog).

Finding reset is useful for two reasons:

- **Reading flash in-circuit.** Holding the processor in reset (by connecting its reset pin to ground through a wire or a button) stops it fighting your programmer for the SPI bus. See [SPI and flash chips](lesson:wired-interfaces/spi-flash).
- **Debugging.** Many debug probes want the reset line too, to stop the processor before its firmware runs.

To find it: look up the reset pin in the processor's datasheet and trace it, or look for a pad that reads the supply voltage, connects to a small capacitor to ground, and makes the board restart when briefly shorted to ground (through a resistor, as a precaution).

## Boot straps

At reset, many processors read a few pins to decide **where to boot from**, or whether to enter a **download mode** that accepts code over USB or UART. These are the **boot straps**, set by resistors pulling each pin up or down. Production boards fit one combination; the footprints for others are often still there.

| Processor family | Strap | What it does |
| --- | --- | --- |
| ESP32, ESP8266 | GPIO0 low at reset | Serial download mode: the ROM accepts commands to read and write flash over UART |
| STM32 | BOOT0 high at reset (with BOOT1 or option bytes) | Starts the ROM bootloader (UART, USB DFU and others) instead of user flash |
| RP2040 | QSPI chip select held low at reset (the BOOTSEL button) | USB mass-storage and PICOBOOT mode: accepts new firmware over USB |
| Many router and camera SoCs | Resistors on a few pins | Choose SPI NOR, SPI NAND, NAND or eMMC boot, crystal frequency, or a USB recovery mode |
| Allwinner, Rockchip, NXP i.MX and others | A button, a pin, or an empty or unreadable boot medium | A USB recovery mode (FEL, MaskROM, Serial Download) that loads code over USB |

What a download mode allows depends on the chip and its security settings: on an unprotected part it typically reads and writes the flash or runs code; on a secured part it may only accept signed images. Either way, the datasheet's boot chapter tells you which straps exist and what each setting does, and the board tells you how they're set.

To find straps on a board: trace the strap pins named in the datasheet to their resistors, and look for **pairs of resistor footprints** on the same pin, one fitted and one empty, or a pad labelled BOOT, MODE or a test point next to a resistor to ground.

## A worked example

A home router, opened for the first time:

1. **Input:** a 12 V jack feeds a buck regulator (an 8-pin chip beside a 4.7 µH inductor) making 3.3 V, and a second buck making 1.1 V for the SoC core. An LDO makes 1.8 V. Measured: 12.1 V, 3.31 V, 1.10 V, 1.80 V.
2. **Which rail feeds the flash?** Continuity from the SOIC-8 flash's pin 8 reaches the 3.3 V rail: the flash and your programmer run at 3.3 V.
3. **Crystals:** `40.000` next to the SoC, `25.000` next to the switch chip.
4. **Reset:** the SoC's reset ball (from its datasheet ballout) reaches, through a via, a 10 kΩ resistor to 3.3 V, a 100 nF capacitor, and the reset button. Clipping a wire from the button's pad to ground holds the SoC in reset.
5. **Straps:** two resistor footprints near the SoC, labelled in the datasheet as the boot-source pins: one fitted to ground, one empty. The fitted combination selects SPI NOR.

Now the flash can be read in-circuit at 3.3 V with the SoC held in reset, and the board can be run from a bench supply at 12 V with a 1 A limit.

## Going further

- Read the "power supply" and "boot" chapters of your target processor's datasheet before measuring.
- Use the bench supply's current reading as an activity monitor: watch it during boot and when the radio transmits.

## Recap

- A board turns one input into several rails; LDOs have no inductor, buck regulators do, PMICs make many rails at once.
- Map the power tree with continuity from regulator outputs to supply pins, and measure each rail; the rail sets each chip's logic level.
- Power a board from its low-voltage input with a bench supply, a current limit, and ground connected first; keep away from mains sections.
- Crystal frequencies hint at the chip they feed: 25 MHz Ethernet, 40 MHz Wi-Fi, 32.768 kHz real-time clock.
- Holding the reset line low keeps the processor off the bus while you read its flash.
- Boot straps, read at reset, choose the boot source and can open a download mode; the datasheet's boot chapter lists them.
