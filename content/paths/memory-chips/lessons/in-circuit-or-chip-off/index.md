---
title: Reading chips on the board and off it
summary: Why in-circuit reads fail and the escalating ways to fix them, from holding reset to lifting a pin, reading through the device's own bootloader, and removing the chip with hot air for a socket, plus the adapters for each package and how to put a chip back.
minutes: 25
status: draft
---
## Two ways to read a chip

You can read a memory chip **in-circuit**, with a clip or probes while it stays soldered to the board, or **chip-off**, by removing it and reading it in a socket. In-circuit is quick and leaves the device untouched; chip-off is reliable but takes skill, heat and risk. The article [In-circuit or chip-off?](article:in-circuit-or-chip-off) gives the short version. This Lesson is the bench manual: why in-circuit fails, each fix in order of how invasive it is, and how to take a chip off and put it back.

::figure[A decision path for reading a memory chip, from least to most invasive.]{src="./reading-decision.svg" alt="A flowchart. If a clip or probes can reach the chip's pins (SOIC, TSSOP), read with the processor in reset. If two reads match, you're done: verify it. If not, isolate the chip by lifting VCC or chip select, or power the board and stop it in its bootloader; if reads now match, you're done. If not, go to chip-off. If the pins are hidden (WSON, BGA, TSOP), check for test points, a bootloader or a debug port that can read the chip; if there is one, read through it; otherwise chip-off: remove the chip and read it in a socket or adapter."}

## Why in-circuit reads fail

When you clip a programmer onto a flash chip on an unpowered board, the programmer's VCC lead powers the chip, and the whole rail it sits on. On most boards that's the processor's I/O supply too.

| What happens | Effect on your read |
| --- | --- |
| The programmer can't supply the whole board's current | VCC sags; the chip and the programmer misbehave; reads fail or return garbage |
| The processor boots from the programmer's power | It drives the same SPI lines, causing contention and corrupted, inconsistent reads |
| Other chips on the bus (a second flash, a display, a sensor) wake up | They load the lines or answer when they shouldn't |
| The board's own pull-ups, series resistors or level shifters sit between the clip and the chip | Slow edges at the programmer's clock speed |

The signature of all of these is **two reads that don't match**, or a read that's all FFh, all 00h, or repeating patterns. The fix depends on which one you're facing.

## Escalating fixes

Try them in order: each is more invasive than the last.

| Fix | How | Works when | Risk |
| --- | --- | --- | --- |
| **Slow down** | Lower the programmer's clock (a divisor on FT2232H tools, `spispeed=` on Linux SPI) | Edges are degraded by long wires or series resistors | None |
| **Hold the processor in reset** | Pull its reset pin or reset test point low (many programmers have a RST lead) | The processor tri-states its SPI pins in reset (most do) | Low |
| **Power the board from its own supply instead** | Don't connect the clip's VCC; power the board normally, stop it in its bootloader or hold reset, then read | The programmer can't supply the board's current | Low: never connect two supplies to one rail |
| **Isolate the chip's supply** | Lift the chip's VCC pin (or cut a trace or remove a 0 Ω link) and feed only the chip | The rail powers too much | Medium: a lifted leg can break off |
| **Isolate chip select** | Lift /CS so the processor can't select it | The processor drives the bus even in reset | Medium |
| **Read through the device** | Use the bootloader's or a debug port's own commands to read the chip | Pins aren't reachable, or isolation fails | Low, if the bootloader is accessible |
| **Chip-off** | Remove the chip and read it in a socket | Nothing else works, or the package has no reachable pins | High: heat, pad damage |

A few notes from practice:

- **Find the reset pin first.** The processor's datasheet names it; on the board it's often a test point, a pad next to a reset button, or a supervisor chip's output. [Power, clocks and boot straps](lesson:pcb-reverse-engineering/power-clocks-and-straps) shows how to find it.
- **Never back-feed a powered board.** If the board has its own power, the programmer's VCC lead stays disconnected. Ground is always connected.
- **Lifting a pin** means heating one leg with a fine iron while gently lifting it with a needle or a sharp blade, until it clears its pad. Feed the chip's VCC to the lifted leg with a short wire. Put it back afterwards with a dab of solder.

### Reading through the device itself

A device's own bootloader often reads its flash for you, and so does a debug port. These don't need a clip at all:

| Path | Typical commands | Gives you |
| --- | --- | --- |
| U-Boot on a serial console | `sf probe; sf read <addr> <offset> <len>` then `md.b` to print it; `nand dump`; `mmc read` | Any part of NOR, NAND or eMMC, printed as hex for you to capture and convert |
| A vendor bootloader's menu | Upload or "backup" options, TFTP uploads | Whole partitions over the network |
| SWD or JTAG on the processor | Halt, then read the flash through memory-mapped XIP or the flash controller | Flash contents without touching the chip |

Printing megabytes as hex over a 115,200-baud console is slow (roughly 6 minutes per MB, since each byte becomes three or four characters), but it's non-invasive, and a script can capture and convert it. [Wired interfaces](path:wired-interfaces) covers the console and debug ports.

## Clips, probes and adapters

| Package | In-circuit | Off the board |
| --- | --- | --- |
| SOIC-8 | A SOIC-8 test clip (the spring type grips better than cheap pinch clips) | SOIC-8 socket adapter, 150 or 208 mil |
| TSSOP-8, MSOP-8 | A fine-pitch clip or individual probes | TSSOP socket |
| WSON-8 / USON-8 | A pogo-pin probe pressed onto the exposed pad edges, if any; otherwise none | WSON-8 pogo socket (6 × 5 or 8 × 6 mm) |
| SOIC-16 | SOIC-16 clip | SOIC-16 socket |
| TSOP-48 | Very fine probes on the legs; impractical for a full read | TSOP-48 ZIF socket on a universal programmer |
| BGA (NOR, NAND, eMMC) | Test points or vias that carry the signals (eMMC ISP points, covered in [eMMC and SD](lesson:memory-chips/emmc-and-sd)) | BGA socket matched to the ball count and size |

Check the socket matches both the **package** and the **body width**: a 208-mil SOIC won't seat in a 150-mil socket.

## Taking a chip off

### What you need

| Item | Why |
| --- | --- |
| Hot-air rework station | Melts all the solder joints at once |
| Bottom preheater (or a hot plate) | Heats the board slowly so it doesn't warp and the top needs less heat; essential for BGAs and large boards |
| Flux (no-clean gel) | Helps solder flow and heat transfer |
| Low-melt solder alloy (optional) | Mixed into leaded joints, keeps them liquid longer: great for SOIC and TSOP |
| Kapton tape, aluminium tape | Shields nearby plastic parts and connectors from hot air |
| Fine tweezers or a vacuum pickup | Lifts the part without dragging it |
| Desoldering braid, isopropyl alcohol | Cleans pads afterwards |
| Fume extraction, eye protection | Flux fumes and spitting solder |

### The procedure

1. **Photograph** the area and note the chip's orientation (pin 1).
2. **Shield** nearby connectors, plastic parts and electrolytic capacitors with tape.
3. **Preheat** the board from below to around 100–150 °C.
4. **Flux** the chip's joints (or around a BGA's edge).
5. **Heat** with hot air, moving in small circles over the chip: typically 300–380 °C with moderate airflow for leaded packages, depending on the station and board. Keep the nozzle a centimetre or two away.
6. **Test** gently with tweezers. Lift only when the part moves freely: if you have to pull, the solder isn't molten and you'll tear pads off the board.
7. **Clean** the pads and the chip's legs or balls with braid and flux, then alcohol.

For a BGA, add a few points: watch for the chip to "settle" slightly as the balls melt; nudge it gently to confirm; and expect to **reball** it (with a stencil and solder balls) before it can go in some sockets or back on the board.

### Damage to avoid

| Problem | Cause | Prevention |
| --- | --- | --- |
| Lifted or torn pads | Pulling before the solder melted | Wait until it moves freely; use low-melt alloy |
| Melted connectors, warped plastic | Hot air spreading | Shield; use a smaller nozzle |
| A warped or delaminated board | Too much heat from the top only | Preheat from below |
| "Popcorning" (a cracked chip) | Moisture inside the package turning to steam | Bake old or humid boards (a few hours at about 100–125 °C) before heating BGAs |
| Blown-off small parts | Airflow too high | Lower airflow, keep the nozzle moving |
| Data damage | Excessive or prolonged heat on the memory | Limit time at temperature; preheat so the top heat is short |

Practise on scrap boards before working on the device that matters. Desoldering is a skill, and the first few attempts nearly always lift a pad.

## Putting it back

After reading, the chip usually needs to go back:

- **SOIC and TSOP**: tack two opposite corner pins, check alignment, then drag-solder the rest with flux and clean up bridges with braid.
- **WSON**: tin the pads lightly, flux, place, and reflow with hot air; the chip pulls itself into alignment.
- **BGA**: reball, flux the pads, align by the silkscreen outline, reflow with preheat.
- **A socketed riser**: for repeated experiments, solder a small adapter board with a socket in the chip's place, so you can swap chips or move them to the programmer without heat.

Check the device boots, and compare a fresh read with your dump.

## Verifying any dump

However you read it, a dump earns trust only when:

| Check | How |
| --- | --- |
| Two or more reads match | `sha256sum read1.bin read2.bin` |
| The size matches the chip | Bits ÷ 8, from the part number or JEDEC ID |
| It isn't empty or patterned | Look through `hexdump -C dump.bin` for long runs of FF or 00 where data should be |
| It isn't repeated | Compare the two halves (addressing errors) |
| The structure makes sense | `binwalk dump.bin` finds a bootloader, kernel and filesystems where the boot log says they are |
| It matches known parts | Compare the kernel and root filesystem with the vendor's update file, if you have it |

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Clip VCC connected while the board is powered | Two supplies fighting on one rail | Connect only ground and data when the board has power |
| Skipping the reset hold | Inconsistent, corrupted reads | Find reset first |
| Pulling a chip before the solder melts | Torn pads, a damaged device | Wait for free movement |
| No preheat on a BGA | Warped board, cracked joints, popcorning | Preheat; bake if humid |
| Assuming one read is good | Analysing corrupted data | Two matching reads, always |

## Going further

- **Louis Rossmann's** and **NorthridgeFix's** repair videos show hot-air technique on real boards.
- **IPC-7711/7721** is the industry standard for rework and repair.
- **The Hardware Hacking Handbook** (van Woudenberg and O'Flynn) covers reading memories in its chapters on interfaces.

## Recap

- In-circuit reads fail because the programmer powers the whole board, the processor wakes and drives the bus, or the wiring degrades edges.
- Escalate: slow the clock, hold reset, power the board itself without the clip's VCC, isolate VCC or /CS, read through the bootloader or a debug port, and only then remove the chip.
- Match clips and sockets to the package and its body width; BGA parts need test points or chip-off.
- Chip-off: shield, preheat, flux, heat evenly, lift only when it moves freely, clean, and bake humid boards first.
- Verify every dump: matching hashes, the right size, no repeats or empty patterns, and a structure that matches the boot log.
