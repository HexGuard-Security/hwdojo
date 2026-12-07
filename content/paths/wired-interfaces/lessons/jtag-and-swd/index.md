---
title: "Debug ports: JTAG and SWD"
summary: What a debug port lets you do, how JTAG and SWD differ, how to find and wire one, and how to halt a chip, read its memory and write its flash.
minutes: 18
status: published
---
## More than a console

A serial console lets you read what the firmware chooses to print. A **debug port** goes much further. It talks to debug hardware built into the processor itself, so it works even when the firmware prints nothing at all. Through it you can:

- **Halt** the processor at any moment and resume it again.
- **Read and write its registers**, including the program counter.
- **Read and write memory**: RAM, peripheral registers, and the flash the firmware runs from.
- **Program the flash** with a new image.

That is exactly what engineers need to bring up a board and fix it on the production line, and exactly why an enabled debug port on a shipped product is such a serious finding.

## JTAG and SWD

Two standards cover most devices you will meet.

::figure[JTAG uses four or five signals; SWD, on Arm Cortex-M chips, needs only two plus ground and shares pins with JTAG.]{src="./debug-pins.svg" alt="Two columns. JTAG: TCK clock, TMS mode select, TDI data in, TDO data out, TRST reset (optional), GND ground; noted as four or five signals, chainable. SWD (Arm Cortex-M): SWCLK clock (shares the TCK pin), SWDIO data both ways (shares TMS), nRESET chip reset (optional), GND ground; noted as two signals plus ground."}

**JTAG** (IEEE 1149.1) was designed for testing boards in the factory and became the standard debug interface for many processors. It uses a clock (TCK), a mode select (TMS), data in (TDI) and data out (TDO), with an optional reset (TRST). Several chips can sit on one JTAG **chain**, passing data from one to the next. Beyond debugging, JTAG's **boundary scan** can read and drive the processor's pins directly.

**SWD** (Serial Wire Debug) is Arm's two-wire alternative for Cortex-M microcontrollers: a clock (SWCLK) and a single bidirectional data line (SWDIO). It reaches the same debug hardware as JTAG on those chips, with fewer pins. On parts that offer both, SWCLK shares a pin with TCK and SWDIO with TMS.

Many chips also have an optional reset line, and SWD has an optional trace output (SWO) for debug messages.

## How JTAG works inside

Every JTAG device contains a **TAP** (Test Access Port) controller: a small state machine stepped by TCK, with TMS choosing the path at each step. It has two kinds of register:

- the **instruction register (IR)**, which selects what the device should do, and
- several **data registers (DR)**, selected by the instruction, which hold the data for it.

A JTAG operation is "shift an instruction into IR, then shift data in and out of the DR it selects", with TDI carrying bits in and TDO carrying them out at the same time. Three data registers exist on nearly every device:

| Register | Selected by | What it holds |
| --- | --- | --- |
| **IDCODE** | IDCODE instruction (often the default after reset) | A 32-bit ID: manufacturer, part and version |
| **BYPASS** | BYPASS (all ones) | A single bit, so a device can be skipped in a chain |
| **Boundary scan** | SAMPLE/PRELOAD, EXTEST | One bit per pin, for reading or driving the chip's pins |

Beyond these, processor vendors add their own instructions that open the debug logic: that's how a probe halts the CPU and reads memory.

### Reading an IDCODE

An IDCODE is the first thing a probe reads, and it identifies the chip without any documentation:

| Bits | Field |
| --- | --- |
| 31–28 | Version |
| 27–12 | Part number |
| 11–1 | Manufacturer (a JEDEC JEP106 code) |
| 0 | Always 1 |

For example, `0x4BA00477` decodes to version 4, part 0xBA00, manufacturer 0x23B: that's **Arm**, and the part is an Arm debug port. A Cortex chip often shows an Arm debug port ID like this one, sometimes followed by a second TAP from the chip vendor, which identifies the actual part. OpenOCD prints what it finds when it scans a chain:

```
Info : JTAG tap: auto0.tap tap/device found: 0x4ba00477 (mfg: 0x23b (ARM Ltd), part: 0xba00, ver: 0x4)
Info : JTAG tap: auto1.tap tap/device found: 0x06413041 (mfg: 0x020 (STMicroelectronics), part: 0x6413, ver: 0x0)
```

Two TAPs in a chain here: the Arm debug port and an ST boundary-scan TAP, which together say "an STM32".

### Boundary scan

Boundary scan puts a register cell between the chip's core and each of its pins. With **SAMPLE** you capture every pin's state at once: useful to see what a chip is doing to pins you can't reach. With **EXTEST** you drive pins yourself, which can toggle another chip's lines (for example to read a flash chip attached to the processor) while the processor's own code stays out of the way. The chip's **BSDL file**, published by the vendor, maps each bit to a pin. Boundary scan is slow and specialised, but it works on chips whose debug features are locked.

## How SWD works inside

SWD reaches the same debug hardware with a packet protocol on one data line. A transaction is a request (8 bits, from the probe), a turnaround, a 3-bit acknowledgement from the target (OK, WAIT or FAULT), and 32 bits of data with a parity bit. Behind it sits Arm's **CoreSight** architecture:

- the **Debug Port (DP)**, which the probe talks to directly; reading its IDCODE (for example `0x2BA01477` on many Cortex-M3 and M4 chips) is the first step of any SWD connection;
- one or more **Access Ports (AP)**, of which the **MEM-AP** gives access to the processor's memory map, including the debug registers that halt the core.

So "reading memory over SWD" means asking the DP to select the MEM-AP, writing an address into it, and reading the data register. Tools hide this, but when a connection reaches the DP and fails at the AP, you'll know it's the memory access that's refused, not the wiring.

## Finding the header

Debug headers are easy to recognise once you have seen a few:

- **Standard connectors**: the 20-pin 2.54 mm ARM JTAG header, or the small 10-pin 1.27 mm Cortex debug connector, sometimes populated, often just pads.
- **Pad rows** of four to six, sometimes labelled with SWDIO, SWCLK, TCK, TMS or just numbers.
- **Test points** that trace back to the processor's debug pins. The datasheet tells you which pins they are.
- **Tag-Connect footprints**: a cluster of small pads with three holes, made for a spring-loaded cable.

The common standard layouts:

| Header | Pitch | Pins | Used for |
| --- | --- | --- | --- |
| Arm 20-pin | 2.54 mm | VTref, TRST, TDI, TMS/SWDIO, TCK/SWCLK, RTCK, TDO/SWO, RESET, many GND | JTAG and SWD on older Arm boards |
| Cortex debug 10-pin | 1.27 mm | VTref, SWDIO/TMS, SWCLK/TCK, SWO/TDO, TDI, RESET, GND | The most common on modern Cortex-M boards |
| Cortex debug + ETM 20-pin | 1.27 mm | As 10-pin, plus trace data | Boards with instruction trace |
| TI 14-pin | 2.54 mm | TMS, TDI, TDO, TCK, TRST, EMU0/1 | Texas Instruments DSPs and processors |
| MIPS EJTAG 14-pin | 2.54 mm | TRST, TDI, TDO, TMS, TCK, RST | Many older routers with MIPS SoCs |

**VTref** is the target's logic voltage, fed to the probe so it can match levels. Never drive it.

Measure before you wire, exactly as you would for a UART. Find ground with continuity, find the supply, and note the logic level. Debug lines usually sit high or float, and don't show boot activity the way a console TX does, so the datasheet and the board's traces matter more here. When nothing is labelled, the electrical behaviour of each signal narrows things down:

| Signal | Typical idle state on a powered board |
| --- | --- |
| TCK / SWCLK | Pulled low or high weakly; no activity until a probe drives it |
| TMS / SWDIO | Pulled up (often 10–100 kΩ) |
| TDI | Pulled up |
| TDO | Driven by the chip, or floating while idle |
| TRST | Often pulled **down**, holding the TAP in reset until a probe releases it |
| RESET | Pulled up, with a capacitor to ground; resets the board when shorted to ground |

A pin with a pull-up reads the supply voltage on a multimeter but sinks a little current when pulled down through a resistor; a floating pin drifts. When that isn't enough, tools such as the JTAGulator (or open-source equivalents on a microcontroller board) try every combination of candidate pins, looking for a valid IDCODE (JTAG) or a DP acknowledgement (SWD), and tell you which pin is which.

## Connecting a probe

A **debug probe** sits between your computer and the port. **OpenOCD** is the open-source software most people drive them with; vendors also ship their own tools. Wire ground first, then the debug signals, and match the probe's voltage to the target.

| Probe | Protocols | Voltage | Notes |
| --- | --- | --- | --- |
| SEGGER J-Link | JTAG, SWD | 1.2–5 V | Fast, very wide chip support, vendor software and OpenOCD |
| ST-Link (V2, V3) | SWD, JTAG (STM32 only for JTAG on V2) | 1.65–3.6 V | Cheap, built into ST development boards; clones are common |
| CMSIS-DAP (e.g. Raspberry Pi Debug Probe, DAPLink) | SWD, some JTAG | Usually 3.3 V | Open standard, works with OpenOCD and pyOCD |
| FT2232H / FT232H boards | JTAG, SWD (with a resistor) | 1.8–3.3 V with level shifting | Flexible, also does SPI and UART |
| Bus Pirate, Tigard, Glasgow | JTAG, SWD and more | 1.8–5 V | Multi-tool; slower for big dumps |

OpenOCD needs two configuration files: one for the **interface** (the probe) and one for the **target** (the chip family), for example:

```
openocd -f interface/cmsis-dap.cfg -f target/rp2040.cfg
```

It then listens for a command connection (telnet on port 4444) and a GDB connection (port 3333).

A first OpenOCD session on an SWD target usually looks like this:

```text
> init
> halt
> mdw 0x20000000 4
> dump_image ram.bin 0x20000000 0x10000
> resume
```

- `init` connects and identifies the chip's debug port.
- `halt` stops the processor, so memory holds still while you read it.
- `mdw` (memory display word) reads 32-bit words from an address.
- `dump_image` saves a range of memory to a file.
- `resume`, or `reset run`, sets the firmware going again.

### Debugging with GDB

OpenOCD's commands are enough for dumping and writing. To follow the firmware as it runs, connect GDB (`gdb-multiarch` or `arm-none-eabi-gdb`) to OpenOCD:

```
$ arm-none-eabi-gdb
(gdb) target extended-remote localhost:3333
(gdb) monitor reset halt
(gdb) info registers pc sp
pc             0x100001e8          0x100001e8
sp             0x20041f00          0x20041f00
(gdb) x/8wx 0x20000000            # eight words of RAM
(gdb) break *0x10000340           # stop when the code reaches this address
(gdb) continue
```

With a disassembly of the dump open beside it, breakpoints let you stop at the function you care about and look at its arguments in registers: the fastest way to confirm what a piece of code does. Cortex-M chips have a handful of hardware breakpoints (often 4 to 8); code running from flash can only use those.

## Knowing where to look

To read memory, you need the chip's **memory map**, from its datasheet or reference manual. Most Cortex-M chips put flash low and RAM at `0x20000000`. The RP2040, used in the SWD Labs on hwdojo, reads its external flash through a window starting at `0x10000000` and has its RAM at `0x20000000`.

**Flash** holds the firmware: code, constant strings, configuration, and sometimes keys. **RAM** holds what the firmware is doing right now. Secrets that are stored encrypted in flash are often decrypted into RAM while the device runs, which is why a halted chip's RAM is worth dumping too.

## Writing: RAM and flash behave differently

You can **write RAM** with `mww` (memory write word) while the firmware runs. The change takes effect at once, but it only lasts until the next reset, when the firmware starts again from flash.

To make a change survive a reset, you have to **write flash**, and NOR flash has a rule that catches everyone once:

- **Erasing** sets every bit in a whole **sector**, often 4 KB, to 1, so the bytes read `0xff`.
- **Programming** can only change bits from 1 to 0.

So writing new data over old data without erasing first gives you the AND of the two, not the new data. And because an erase always covers a whole sector, anything else in that sector is lost unless you write it back. The safe pattern is: dump the whole sector, change the bytes you need, then erase and program the whole sector back. In OpenOCD, `flash write_image erase` does the erase for you.

## Locked ports

Manufacturers can lock debug access, and good products do. A locked port may still connect but refuse to read memory, or not answer at all. Common schemes:

| Family | Mechanism | What a probe sees when locked |
| --- | --- | --- |
| STM32 | Readout Protection (RDP) level 1 or 2 | Level 1: connects, flash reads refused; unlocking erases the flash. Level 2: debug permanently disabled. |
| Nordic nRF52 / nRF53 | APPROTECT | The DP answers, the MEM-AP refuses access; recovery erases the chip. |
| NXP, Microchip and others | Security bits or fuses | Varies: refused reads, or no answer at all. |
| Application processors | Fuses disabling JTAG, or authenticated debug | No TAP on the chain, or a TAP that needs a signed token. |
| RP2040 | None | Full access to anyone with the pads. |

From the outside, the useful distinction is between a port that **isn't there** (no IDCODE, nothing answers: disabled or not wired) and a port that **answers but refuses** (locked by configuration). The second tells you the protection exists and roughly what kind; the Debug lockdown Lesson in the Embedded security Path covers how these protections are designed and assessed.

## When it doesn't work

| Symptom | Likely cause | What to try |
| --- | --- | --- |
| OpenOCD: "all ones" or "all zeroes" IDCODE | Wiring, no common ground, TDO not connected, wrong voltage | Check ground and VTref; check each line with continuity to the chip. |
| JTAG chain found, then errors | Wrong IR lengths for unknown TAPs, or too fast | Lower `adapter speed` (try 100 kHz); let OpenOCD autoprobe the chain. |
| SWD: "Error connecting DP" | SWDIO and SWCLK swapped; chip in deep sleep; reset line holding it | Swap the pair; connect under reset (`reset_config srst_only connect_assert_srst`). |
| DP connects, memory reads fail | Debug locked (RDP, APPROTECT), or the core is powered down | Read the chip's protection status; don't run unlock commands, which may erase it. |
| Halts, then the board resets | A watchdog timer | Freeze the watchdog in debug mode (many chips have a debug-freeze bit) or work quickly. |
| Flash write fails | Wrong flash driver in the target config; protection; core running | Halt first; check the target config matches the chip and its flash. |

## Try it on the Bench

Two Labs put this into practice, and both need a Pass:

- [Dump a locked device over SWD](lab:swd-dump): a door controller with no console. Wire the probe, halt the chip, dump its flash and RAM, and find the key it hides.
- [Patch a door lock's flash over SWD](lab:swd-patch): open a lock by writing RAM, then make the change stick by patching its configuration in flash.

## Going further

- Read the debug chapter (often called "Debug support" or "SWD/JTAG") of your chip's reference manual: it lists the IDCODE, the protection options and any debug-freeze bits.
- Scan a development board you own with OpenOCD and decode every IDCODE in its chain.
- Arm's CoreSight and ADIv5 documentation explains the DP and AP registers behind every SWD tool.

## Recap

- A debug port talks to the processor's own debug hardware: halt, registers, memory and flash, whatever the firmware does.
- JTAG uses TCK, TMS, TDI and TDO; SWD uses SWCLK and SWDIO, plus ground.
- Halt before you dump, and use the memory map to know where flash and RAM are.
- RAM writes last until reset. Flash writes need an erase first, and an erase clears a whole sector.
- JTAG shifts instructions and data through a TAP; the 32-bit IDCODE names the manufacturer and part. SWD reaches a DP, then a MEM-AP for memory.
- A port that answers but refuses reads is locked by configuration; one that doesn't answer may be disabled or not wired.
