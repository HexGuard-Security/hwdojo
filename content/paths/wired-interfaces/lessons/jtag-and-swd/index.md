---
title: "Debug ports: JTAG and SWD"
summary: What a debug port lets you do, how JTAG and SWD differ, how to find and wire one, and how to halt a chip, read its memory and write its flash.
minutes: 7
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

## Finding the header

Debug headers are easy to recognise once you have seen a few:

- **Standard connectors**: the 20-pin 2.54 mm ARM JTAG header, or the small 10-pin 1.27 mm Cortex debug connector, sometimes populated, often just pads.
- **Pad rows** of four to six, sometimes labelled with SWDIO, SWCLK, TCK, TMS or just numbers.
- **Test points** that trace back to the processor's debug pins. The datasheet tells you which pins they are.
- **Tag-Connect footprints**: a cluster of small pads with three holes, made for a spring-loaded cable.

Measure before you wire, exactly as you would for a UART. Find ground with continuity, find the supply, and note the logic level. Debug lines usually sit high or float, and don't show boot activity the way a console TX does, so the datasheet and the board's traces matter more here. When nothing is labelled, tools such as the JTAGulator try every pin combination for you.

## Connecting a probe

A **debug probe** sits between your computer and the port: a J-Link, an ST-Link, a CMSIS-DAP probe such as a Raspberry Pi Debug Probe, or a cheap clone. **OpenOCD** is the open-source software most people drive them with. Wire ground first, then the debug signals, and match the probe's voltage to the target.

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

Manufacturers can lock debug access, and good products do. STM32 chips have Readout Protection levels, Nordic chips have APPROTECT, and many others have fuses that disable the port for good. A locked port may still connect but refuse to read memory, or not answer at all. Older and cheaper chips have known weaknesses in their locks, which is a topic for later Paths. The RP2040 has no lock of its own, so any RP2040 product with its SWD pads exposed is open to a probe.

## Try it on the Bench

Two Labs put this into practice, and both need a Pass:

- [Dump a locked device over SWD](lab:swd-dump): a door controller with no console. Wire the probe, halt the chip, dump its flash and RAM, and find the key it hides.
- [Patch a door lock's flash over SWD](lab:swd-patch): open a lock by writing RAM, then make the change stick by patching its configuration in flash.

## Recap

- A debug port talks to the processor's own debug hardware: halt, registers, memory and flash, whatever the firmware does.
- JTAG uses TCK, TMS, TDI and TDO; SWD uses SWCLK and SWDIO, plus ground.
- Halt before you dump, and use the memory map to know where flash and RAM are.
- RAM writes last until reset. Flash writes need an erase first, and an erase clears a whole sector.
