---
title: "SPI and flash chips"
summary: How SPI works, how to identify the flash chip that holds a device's firmware, and how to read it in-circuit or off the board without getting a bad dump.
minutes: 18
status: draft
---
## Where the firmware lives

Most embedded devices keep their firmware outside the processor, in a separate [flash chip](term:spi-flash). Routers, cameras, smart speakers and set-top boxes boot from it, and on many of them it's a small 8-pin chip that talks **SPI**. Read that chip and you have a copy of everything the device runs: the bootloader, the operating system, the applications, and often the configuration and secrets that ship with them.

That makes reading SPI flash one of the most useful skills in hardware hacking. It works whatever the firmware does: the console can be disabled and the debug port locked, and the flash still has to give its contents to whoever asks over SPI.

## Four wires and a clock

**SPI** (Serial Peripheral Interface) connects one controller, usually the processor, to one or more peripheral chips. It uses four signals:

| Signal | Also called | Direction | Job |
| --- | --- | --- | --- |
| **SCLK** | CLK, SCK | Controller → chip | The clock |
| **MOSI** | COPI, DI, SI | Controller → chip | Data to the chip |
| **MISO** | CIPO, DO, SO | Chip → controller | Data from the chip |
| **CS#** | CS, SS, nCS | Controller → chip | Chip select: low means "you" |

Unlike I2C, there are no addresses. Each chip has its own [chip-select](term:chip-select) line, and only the chip whose CS# is held low listens. Data flows both ways at once, one bit per clock in each direction, and there's no acknowledgement: the controller simply clocks bits in and out. SPI is also fast. Flash chips are commonly clocked at tens of megahertz.

The clock's idle level and which edge the data is read on vary between chips; together they're called the **SPI mode** (0 to 3). Flash chips almost always use mode 0 or mode 3, and flash tools pick it for you.

::figure[An SPI NOR flash chip in an 8-pin SOIC package, with its standard pinout. Pin 1 is marked by a dot or a notch.]{src="./soic8.svg" alt="A top view of an 8-pin chip. Left side, from the top: pin 1 CS#, pin 2 DO (MISO), pin 3 WP#, pin 4 GND. Right side, from the bottom: pin 5 DI (MOSI), pin 6 CLK, pin 7 HOLD# or RESET#, pin 8 VCC. A dot marks pin 1 in the top-left corner."}

## Identifying the chip

SPI NOR flash chips are made by a handful of companies, and their markings are easy to look up. Part numbers starting **W25Q** (Winbond), **MX25L** (Macronix), **GD25Q** (GigaDevice) or **EN25Q** (EON) are all SPI flash. The number usually encodes the size in **megabits**: a W25Q128 holds 128 Mbit, which is 16 MiB.

Almost all of them share the 8-pin pinout in the figure, so a single test clip fits them all. Two pins have optional jobs:

- **WP#** (write protect) and **HOLD#** are active low. On a board they are usually tied high and you can ignore them when reading.
- On some parts pin 7 is **RESET#** instead of HOLD#. It also needs to be high.

Once wired, a tool confirms the chip by asking it. Command 0x9F, [Read JEDEC ID](term:jedec-id), returns three bytes:

1. the **manufacturer** (0xEF for Winbond, 0xC2 for Macronix, 0xC8 for GigaDevice),
2. the **memory type**,
3. the **capacity**, as a power of two: 0x18 means 2²⁴ bytes, or 16 MiB.

If the ID comes back as all 0xFF or all 0x00, nothing is answering. Check the wiring before anything else.

| First ID byte | Manufacturer | Common part prefixes |
| --- | --- | --- |
| 0xEF | Winbond | W25Q, W25X |
| 0xC2 | Macronix | MX25L, MX25U (1.8 V) |
| 0xC8 | GigaDevice | GD25Q, GD25LQ (1.8 V) |
| 0x20 | Micron (and older ST/Numonyx) | N25Q, MT25Q, M25P |
| 0x1C | EON | EN25Q, EN25F |
| 0x01 | Cypress/Infineon (Spansion) | S25FL |
| 0x9D | ISSI | IS25LP, IS25WP (1.8 V) |
| 0x68 | Boya | BY25Q |
| 0x0B | XTX | XT25F |

A "U", "LQ" or "WP" in the part name often means a **1.8 V** part. And capacities in the last ID byte map like this: 0x14 is 1 MiB, 0x15 is 2 MiB, 0x16 is 4 MiB, 0x17 is 8 MiB, 0x18 is 16 MiB, 0x19 is 32 MiB.

Chips also answer **SFDP** (command 0x5A), a table describing their own size, erase sizes and fast-read modes. flashrom and other tools use it to handle parts they don't know by name.

## How a read works

Reading SPI flash is pleasingly simple. The controller pulls CS# low, sends the command **0x03 (Read Data)** and a **3-byte address**, then keeps clocking. The chip sends back one byte after another, from that address onward, for as long as CS# stays low. A tool reads the whole chip by starting at address 0 and clocking until it reaches the end.

Writing is less simple, and you won't need it often, but it explains how flash behaves:

- Flash can only change bits from **1 to 0**. To set them back to 1 you **erase** a whole sector, usually 4 KB, which turns every byte in it to **0xFF**.
- A write must be enabled first (command 0x06), then data goes in with **Page Program** (0x02), up to 256 bytes at a time.
- That's why a freshly erased or unused region of a dump is long runs of `FF`.

The commands you'll see in a capture of a processor booting, or in a tool's debug output:

| Command | Name | What it does |
| --- | --- | --- |
| 0x9F | Read JEDEC ID | Returns manufacturer, type and capacity |
| 0x03 | Read Data | Reads from a 3-byte address, at modest clock speeds |
| 0x0B | Fast Read | Like 0x03 with a dummy byte, for higher clock speeds |
| 0x3B / 0xBB | Dual Output / Dual I/O Read | Two data bits per clock |
| 0x6B / 0xEB | Quad Output / Quad I/O Read | Four data bits per clock, using WP# and HOLD# as data lines |
| 0x05 | Read Status Register 1 | Busy flag, write-enable latch, protection bits |
| 0x06 | Write Enable | Must precede every program, erase or status write |
| 0x02 | Page Program | Writes up to 256 bytes within one page |
| 0x20 | Sector Erase | Erases 4 KB |
| 0xD8 | Block Erase | Erases 64 KB |
| 0xC7 or 0x60 | Chip Erase | Erases everything |
| 0x01 | Write Status Register | Changes protection settings |
| 0xB7 | Enter 4-byte address mode | Needed above 16 MiB on many parts |
| 0x4B | Read Unique ID | A per-chip serial number, sometimes used to tie firmware to one chip |

Watching these on a logic analyzer while a device boots tells you which parts of the flash it reads, in what order, and whether it ever writes.

### Dual and quad SPI

Many processors read their flash in **quad** mode: WP# and HOLD# become two more data lines (IO2 and IO3), and four bits move per clock. That matters to you in two ways. Sniffing a quad read needs all six signals on the analyzer and a decoder that understands quad mode. And when you read the chip yourself, the tool uses plain single-bit reads, which every chip supports whatever mode the processor uses.

Chips larger than 16 MiB need 4-byte addresses. Tools handle that, but it's the reason a too-old tool might read only the first 16 MiB of a big chip.

## Reading in-circuit

The quickest way to read a chip is **in-circuit**: leave it soldered to the board and clip onto it with an 8-pin [SOIC test clip](term:soic-clip), wired to a USB flash programmer. Popular choices are CH341A-based programmers, FT2232H boards, a Raspberry Pi's SPI pins, or a Bus Pirate. The open-source tool [flashrom](term:flashrom) drives all of them:

```
flashrom -p ch341a_spi -r dump1.bin
flashrom -p ch341a_spi -r dump2.bin
sha256sum dump1.bin dump2.bin
```

That is: detect the chip, read it, read it again, and check that both reads match. A good run looks like this:

```
$ flashrom -p ch341a_spi -r dump1.bin
flashrom v1.3.0 on Linux 6.1.0 (x86_64)
Found Winbond flash chip "W25Q128.V" (16384 kB, SPI) on ch341a_spi.
Reading flash... done.
$ flashrom -p ch341a_spi -r dump2.bin
...
$ sha256sum dump1.bin dump2.bin
5b1d0f...c27e  dump1.bin
5b1d0f...c27e  dump2.bin
$ ls -l dump1.bin
-rw-r--r-- 1 me me 16777216 dump1.bin
```

16,777,216 bytes is exactly 16 MiB, matching the chip. If flashrom says it found **several** possible chips with the same ID, pick the right one with `-c "W25Q128.V"`, using the marking on the package.

In-circuit reading has one big catch. The programmer has to power the flash chip through its VCC pin, and that pin is joined to the rest of the board's supply. So you are [back-powering](term:back-powering) the board. Often the processor wakes up, starts booting from the very chip you're reading, and drives the same SPI lines. Two controllers fighting over a bus give you garbage. To avoid that:

- **Hold the processor in reset**, if you can find its reset line or a reset button.
- **Read twice and compare.** Matching hashes are your evidence of a good dump. If they differ, the board is interfering.
- **Lift the chip's VCC pin** or cut its supply trace, as a last resort before removing the chip.

Check the voltage, too. Most SPI flash runs at 3.3 V, but newer parts often run at **1.8 V**, and putting 3.3 V on those can damage them. Some cheap programmers also put 5 V on the data lines. Read the chip's datasheet before you connect.

## The status register and write protection

Every SPI flash has a **status register** (read with 0x05), and its bits explain most "the write didn't take" mysteries:

| Bit | Name | Meaning |
| --- | --- | --- |
| 0 | BUSY (WIP) | 1 while a program or erase is running |
| 1 | WEL | Write-enable latch: set by 0x06, cleared after each write |
| 2–4 | BP0–BP2 | Block protect: which part of the chip is read-only (none, the top 64 KB, the top half, all of it…) |
| 5 | TB | Whether protection counts from the top or the bottom of the chip |
| 6 | SEC | Sector or block granularity (on some parts) |
| 7 | SRP0 | Status register protect: together with the WP# pin, locks the BP bits themselves |

On many products the bootloader sets **BP bits** so that its own region can't be overwritten by a buggy update. If **SRP0** is also set and WP# is held low on the board, the protection can't be changed from software at all: only lifting WP# (or removing the chip) allows it. Some chips go further with one-time-programmable lock bits that make the protection permanent.

Reading is never blocked by these bits: SPI NOR flash has no read protection. A vendor who wants the contents secret has to encrypt them, which the Embedded security Path covers.

## Writing back

You'll sometimes want to write a modified image: to restore a backup, to test whether the device checks its firmware, or to change a setting stored in flash. The rules:

1. **Keep a verified original dump**, twice-read with matching hashes, somewhere safe. It's your way back.
2. **Change as little as possible.** Patching one partition is less risky than writing a whole new image.
3. **Write with verification.** `flashrom -p ch341a_spi -w modified.bin` erases, programs and then reads back to verify. Never skip the verify.
4. **Expect protection.** If flashrom reports a protected region or the verify fails at the same place each time, check the status register's BP bits and the WP# pin.

## Reading off the board

When in-circuit reading won't work, take the chip off. With **hot air**, a SOIC-8 chip lifts off in under a minute. Put it in a socket or a SOIC adapter, and read it with nothing else in the way. This [chip-off](term:chip-off) read is the most reliable. It costs a little soldering risk, and you'll need to solder the chip back if you want the device to work again.

## Making sense of the dump

A good dump is a binary file the exact size of the chip. Before you analyze it:

- **Check its size** against the chip's capacity.
- **Look at the first bytes.** A bootloader often starts at address 0.
- **Look for text.** Running `strings` over it usually turns up a bootloader banner, kernel version and file names.
- **Look for long runs of FF.** That's erased, unused space.

The Firmware analysis Path picks up from here: splitting the image into its parts, unpacking its filesystem and finding what's inside.

## NAND and eMMC

Not every device uses SPI NOR. Larger devices store firmware on [NAND](term:nand-flash) flash or [eMMC](term:emmc), which hold gigabytes and need different tools. Raw NAND has bad blocks and error-correcting codes in its dumps, and eMMC is read like an SD card. The method is the same idea: identify the chip, find its datasheet, read it, and verify the read. The tooling is a subject of its own.

## When it doesn't work

| Symptom | Likely cause | What to try |
| --- | --- | --- |
| "No EEPROM/flash device found", ID 0xFFFFFF | Clip not seated; no power to the chip; wrong pin 1 orientation | Reseat the clip; check pin 1; measure VCC on pin 8 while the programmer is connected. |
| ID 0x000000 | MISO stuck low, or the chip held in reset or power-down | Check pin 7 (HOLD#/RESET#) is high; some chips need 0xAB (release power-down) first. |
| Two reads with different hashes | The board's processor is driving the bus | Hold it in reset; try a slower programmer speed; take the chip off. |
| Reads succeed but the file is the wrong size | flashrom chose a different chip with the same ID | Pass `-c` with the exact part name. |
| Only the first 16 MiB looks right on a bigger chip | Old tool without 4-byte addressing | Update flashrom. |
| Write verify fails in the same region | Block protection set | Read the status register; check WP#; clear BP bits if SRP allows. |
| Chip gets hot | Wrong voltage, or back-powering a whole board | Disconnect immediately; check the chip's voltage rating. |

## Try it on the Bench

[Dump a router's SPI flash](lab:spi-flash-dump) puts a home router's flash chip in front of you, with a multimeter and a programmer on a test clip. Find the chip's power pins, clip on and identify it, then read it twice and see what back-powering does to the result. Fix it, get a dump you can trust, and decode the secret in its config partition.

## Going further

- Download the datasheet of the flash on a board you own and compare its status register and protection table with the one above.
- Capture a device booting with a logic analyzer on its flash and decode which regions it reads first.
- Read [In-circuit or chip-off?](article:in-circuit-or-chip-off) for the trade-offs in more detail.

## Recap

- SPI uses four lines: SCLK, MOSI, MISO and CS#. There are no addresses: chip select picks the chip.
- An 8-pin chip marked W25Q, MX25L or GD25Q is SPI NOR flash with a standard pinout. Command 0x9F returns its JEDEC ID.
- Erased flash reads as 0xFF. Reads use command 0x03 and a 3-byte address (4-byte above 16 MiB).
- In-circuit reads back-power the board. Hold the processor in reset, read twice, and compare hashes.
- Check the chip's voltage first. Chip-off is the most reliable read.
- The status register's BP bits and SRP with the WP# pin protect regions from writing, never from reading.
- Keep a verified original before writing anything back, and always write with verification.
