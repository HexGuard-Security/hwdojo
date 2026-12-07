---
title: Identifying unknown pins
summary: A method for working out what an unlabelled group of pads is, from a multimeter, a logic analyzer and the datasheet, with the signatures that tell UART, I2C, SPI, JTAG and SWD apart.
minutes: 14
status: draft
---
## The common situation

The earlier Lessons each started from a bus you already suspected. On a real board you usually start from the other end: a row of unlabelled pads, a cluster of test points, an empty footprint for a connector. This Lesson is a method for getting from "some pads" to "this is an SPI bus, and this pad is the clock", with the tools you already have.

Work from cheap and safe to slower and more involved: look, then measure unpowered, then measure powered, then capture, then confirm with a tool that speaks the protocol.

## Step 1: look and count

Before any measurement, the board tells you a lot:

| Clue | Suggests |
| --- | --- |
| 3–4 pads in a row near the processor or board edge | UART console (TX, RX, GND, maybe VCC) |
| 2 pads plus ground, near a small 8-pin chip marked 24C… | I2C to an EEPROM |
| 4–6 pads that trace to an 8-pin chip marked 25Q…, MX25…, GD25… | SPI flash |
| 5–6 pads, or a 2×5 1.27 mm footprint, tracing to the processor | SWD or JTAG |
| 10, 14 or 20-pin header footprint with many grounds | JTAG (see the header table in [Debug ports](lesson:wired-interfaces/jtag-and-swd)) |
| Pads labelled with letters you don't recognise | Look up the processor's pin names; vendors abbreviate freely |

Then follow the traces. A pad's job is decided by the chip pin it ends on, and the chip's datasheet names that pin. Even partial tracing (a pad goes "towards the processor" or "to the flash chip") rules out most possibilities.

## Step 2: measure unpowered

With the board **off**:

- **Continuity to ground.** Find every ground pad first. Large copper areas, shield cans and the power jack's negative contact are references.
- **Resistance to the supply rail.** Measure each remaining pad to the supply rail (a VCC pad, or a capacitor next to the processor). A value of 1–100 kΩ suggests a **pull-up** resistor: I2C lines, UART RX, JTAG TMS and TDI, and reset lines all tend to have one. A pad that measures a direct short to the rail is the supply itself.
- **Resistance to ground.** A pull-**down** (often on JTAG TRST or a boot-mode pin) shows up the same way against ground.
- **Diode test** from ground to each pad. Every chip input has protection diodes, so a pad wired to a chip shows a reading around 0.4–0.7 V; a pad wired to nothing reads open. That separates live pads from dead ones.

## Step 3: measure powered

Power the board and measure each pad against ground, both during boot and after it settles:

| Reading | Likely |
| --- | --- |
| Steady supply voltage from the instant of power-on | VCC, or a pulled-up input |
| Jumps around during boot, then settles at the supply | An output that's busy at boot: UART TX, or a bus clock or data line |
| Steady near 0 V, but not grounded | An idle clock (SPI mode 0, sometimes SWCLK), an active-low line, or an unused pin |
| Something between ground and supply, steady | A pin in high-impedance (floating), or an analog signal |

The supply voltage also tells you the logic level for everything on the header. Note it before you connect any tool.

## Step 4: capture

A logic analyzer answers most remaining questions. Connect ground and as many candidate pads as you have channels, sample at least 10 MHz (more for SPI flash, which can run at tens of MHz), and capture a full boot. Then look at the shapes:

::figure[What each bus looks like on a logic analyzer during boot. Debug ports stay quiet until a probe drives them.]{src="./bus-signatures.svg" alt="Four panels. UART: one line idling high with irregular bursts of bits and no clock beside it. I2C: a clock line in bursts and a data line that changes with it, both idling high. SPI: a chip-select line that drops low for each transfer, a fast clock during it, and a data line. SWD: two flat lines with no activity during boot."}

The signatures in words:

| Bus | Lines | Idle state | Shape |
| --- | --- | --- | --- |
| UART | 1 per direction | High | Bursts of bits with no clock beside them; every pulse is a multiple of one bit time |
| I2C | 2: clock and data | Both high | A regular clock in bursts of nine pulses per byte; data changes while the clock is low, except at START and STOP |
| SPI | 3–4, plus one select per chip | Select high; clock low or high depending on mode | A select line that goes low to frame each transfer; a fast, regular clock only while it's low; data in multiples of eight clocks |
| Quad SPI flash | 6 | Select high | As SPI, but four data lines change together |
| JTAG | 4–5 | Quiet | No activity at boot unless the board has a chain driven by another chip |
| SWD | 2 | Quiet | No activity at boot |

Then use the analyzer's protocol decoders as a test: if an I2C decoder on two lines shows sensible addresses with ACKs, the hypothesis holds; if it shows nonsense, try the other line as the clock, or another protocol. For UART, the auto-baud option of the decoder (or the shortest pulse) gives the speed.

## Step 5: confirm with a tool that speaks the protocol

A capture shows what the device does on its own; a tool proves you can use the bus:

| Suspected | Confirm with |
| --- | --- |
| UART | A serial adapter at the measured baud rate: readable text |
| I2C | A bus scan (`i2cdetect`, or your adapter's scan): an address that ACKs |
| SPI flash | flashrom or your programmer: a sensible JEDEC ID, never all 0xFF or 0x00 |
| SWD | OpenOCD or a probe's tool: a debug port IDCODE |
| JTAG | A chain scan: an IDCODE with bit 0 set and a known manufacturer |

When the debug pins can't be told apart by measurement, a pin-finding tool (a JTAGulator or an open-source scanner on a microcontroller board) tries every combination of the candidate pads and reports the one where a valid IDCODE or acknowledgement comes back. Set its voltage to the board's logic level first: these tools drive pads, and the wrong level can damage a chip.

## A worked example

A smart plug has five pads in a row, labelled only 1 to 5, near its Wi-Fi module.

1. **Look:** the pads trace towards the module's pins. The module's datasheet lists UART0 TX/RX, GPIO0 (a boot-mode pin) and power on that side.
2. **Unpowered:** pad 5 beeps to ground. Pad 1 shows a short to the 3.3 V regulator's output: VCC. Pads 2, 3 and 4 show diode readings, so they're all live.
3. **Powered:** pad 1 reads 3.3 V. Pad 2 flickers during boot and settles at 3.3 V. Pad 3 reads a steady 3.3 V. Pad 4 reads 3.3 V and, measured unpowered, had about 10 kΩ to the rail.
4. **Capture:** pad 2 shows bursts with no clock; the shortest pulse is 13.5 µs at the very start (74880 baud, the module's boot ROM) and 8.7 µs after that (115200). Pads 3 and 4 never move.
5. **Confirm:** an adapter on pad 2 at 115200 shows the boot log. Pad 3 is RX (typing at the prompt echoes). The datasheet confirms pad 4 is the boot-mode pin with its pull-up: held low at power-on, it puts the module into its flashing mode.

Five pads, five identities, and nothing connected to the board until the measurements said it was safe.

## Safety and good habits

- **Ground first, always.** A tool connected without a common ground reads nonsense and can push current through places it shouldn't.
- **Never drive a pad until you know what it is.** Measuring and capturing are passive; adapters, scanners and probes are not.
- **Match voltage levels.** 1.8 V parts are common, and 3.3 V tools can damage them.
- **Photograph and label as you go.** A board photo with your findings written on it is the most useful page in your notes.
- **Expect more than one bus.** A header can mix a UART with boot-mode pins, or SWD with a UART.

## Going further

- Read the pin description table of your target processor's datasheet: it lists every alternate function each pin can have, which turns "a pad near the processor" into a short list of possibilities.
- Practise on development boards whose pinouts you can check, before trying unknown hardware.
- The [PCB reverse engineering](lesson:pcb-reverse-engineering/finding-interfaces) Path takes board tracing further.

## Recap

- Work from safe to active: look, measure unpowered, measure powered, capture, then confirm with a protocol tool.
- Pull-ups, pull-downs and diode readings classify pads before power is applied.
- Each bus has a signature: UART bursts without a clock, I2C nine-clock bursts on two high-idling lines, SPI framed by a select line, and debug ports silent until probed.
- Confirm each guess by using the bus: readable text, an ACKed address, a JEDEC ID or an IDCODE.
