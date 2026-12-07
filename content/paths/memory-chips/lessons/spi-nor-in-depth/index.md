---
title: SPI NOR flash in depth
summary: The command set behind every SPI NOR chip, status registers and write protection, SFDP, 4-byte addressing, quad mode, 1.8 V parts, unique IDs and security registers, and how to drive flashrom when a chip doesn't behave.
minutes: 25
status: draft
---
## Beyond "clip on and read"

In [Wired interfaces](path:wired-interfaces) you identified an SPI flash and read it with flashrom. Most of the time, that's all it takes. This Lesson covers what's underneath, for the times it isn't: a chip flashrom can't decide on, a 32 MB dump that repeats itself, a write that silently does nothing, a firmware that refuses to boot from a perfect copy of its own flash, or a chip that has secrets outside its main memory.

## The command set

SPI NOR flash chips from different makers share most of their commands, which is why one tool can read hundreds of them. The controller pulls /CS low, sends a one-byte command, then any address and dummy bytes, then data.

| Command | Code | What it does |
| --- | --- | --- |
| Read JEDEC ID | 9Fh | Manufacturer, memory type and capacity (3 bytes) |
| Read Data | 03h | Read from a 3-byte address, continuing until /CS rises |
| Fast Read | 0Bh | The same with one dummy byte, at higher clock rates |
| Dual / Quad Output Read | 3Bh / 6Bh | Data comes back on 2 or 4 lines |
| Quad I/O Read | EBh | Address and data on 4 lines |
| Read Status Register-1 / -2 / -3 | 05h / 35h / 15h | Busy, write enable, protection and configuration bits |
| Write Status Register-1 / -2 | 01h / 31h | Change protection and configuration bits |
| Write Enable / Disable | 06h / 04h | Allow, or forbid, the next program or erase |
| Page Program | 02h | Write up to 256 bytes within one page |
| Sector / Block / Chip Erase | 20h (4 KB), 52h (32 KB), D8h (64 KB), C7h or 60h | Set an area back to FFh |
| Read SFDP | 5Ah | The chip's self-description table |
| Read Unique ID | 4Bh | A factory-programmed ID unique to this chip (often 64 bits) |
| Read / Program / Erase Security Registers | 48h / 42h / 44h | Small one-time-programmable areas outside the main array |
| Enter / Exit 4-byte address mode | B7h / E9h | For chips over 16 MB |
| Read with 4-byte address | 13h (and 0Ch for fast read) | For chips over 16 MB, without changing mode |
| Power down / Release | B9h / ABh | Deep sleep; ABh also returns an older one-byte device ID |
| Enable reset / Reset | 66h / 99h | Software reset |

Two physical facts explain everything about writing: **programming can only change bits from 1 to 0**, and **only an erase sets bits back to 1**, a whole sector at a time. That's why flashrom erases before it writes, and why devices that store settings in NOR flash use the logs you'll meet in [Flash filesystems and layouts](lesson:memory-chips/flash-filesystems-and-layouts).

## Status registers and write protection

::figure[Status Register-1 on a typical SPI NOR flash. The block-protect bits decide how much of the chip refuses writes and erases; SRP0, together with the /WP pin, can lock the register itself.]{src="./status-register.svg" alt="Eight boxes for the bits of Status Register-1, read with command 05h. From bit 7 to bit 0: SRP0, SEC, TB, BP2, BP1, BP0, WEL, BUSY. SRP0 is status register protect: with /WP low, the register can't be changed. SEC protects 4 KB sectors instead of 64 KB blocks. TB counts the protected area from the top or the bottom. BP2 to BP0 set how much of the chip is write-protected. WEL is the write enable latch, set by 06h. BUSY means an erase or program is in progress. SRP0, SEC, TB and BP bits are protection bits kept through power cycles; WEL and BUSY are status bits."}

The protection bits are **non-volatile**: they survive power cycles. Together they define a protected range:

| Bits | Effect |
| --- | --- |
| **BP0–BP2** (sometimes BP3) | Size of the protected area, from none up to the whole chip |
| **TB** | Whether the area starts at the top or the bottom of the address space |
| **SEC** | Protect in 4 KB sectors rather than 64 KB blocks |
| **CMP** (in Status Register-2) | Invert the range: protect everything *except* it |
| **SRP0, SRP1** | Lock the status register: until the next power cycle, or while /WP is low, or (on some chips) permanently |
| **LB1–LB3** (in Status Register-2) | Permanently lock the security registers (one-time) |
| **QE** (in Status Register-2) | Quad enable: /WP and /HOLD become data lines IO2 and IO3 |

What this means in practice:

- **Write protection doesn't stop reading.** BP bits only block program and erase. Every standard SPI NOR chip can be read in full by anyone with a clip.
- **A write that "succeeds" but changes nothing** usually means protected blocks. flashrom's verify step catches it. Recent flashrom versions show and change protection with `--wp-status`, `--wp-disable` and `--wp-range`.
- **The /WP pin only works with SRP.** If SRP0 is set and /WP is held low by the board, the status register can't be changed until /WP goes high. Some devices tie /WP to a GPIO the firmware drives; others tie it to ground permanently, which locks protection as long as the chip is in that board.
- **QE disables the /WP pin.** With quad mode enabled, /WP is a data line, so hardware write protection is off. That's a common design oversight: a board that relies on /WP for protection while running its flash in quad mode isn't protected.

A small number of chips go further: **authenticated** or **secure flash** parts (with names like RPMC, replay-protected monotonic counters, or "TrustME" and "secure flash" product lines) only accept writes, or even reads of some regions, with a cryptographic key. They're still rare in consumer devices, but if a chip's datasheet mentions a root key or authenticated commands, plain flashrom won't be enough.

## SFDP: a chip that describes itself

Most modern chips answer command 5Ah with **SFDP** (Serial Flash Discoverable Parameters, a JEDEC standard, JESD216). The table says:

| SFDP field | Why it helps |
| --- | --- |
| Density | The real size, regardless of what the marking says |
| Erase types and sizes | Which erase commands exist |
| 3- or 4-byte addressing | Whether the chip is over 16 MB and how to address it |
| Supported fast-read modes | Dual and quad commands and their dummy cycles |
| Pointers to vendor tables | Extra parameters, such as voltage or protection details |

flashrom uses SFDP to talk to chips that aren't in its database. If flashrom reports a chip as "unknown SFDP-capable chip", it read the table and can probably still read the chip correctly.

## Addressing above 16 MB

A 3-byte address reaches 2²⁴ bytes = 16 MB. Bigger chips (256 Mbit and up) need **4-byte addressing**, either through dedicated 4-byte commands (13h, 0Ch) or a mode switch (B7h).

This causes a classic false dump: a tool that only sends 3-byte addresses reads the first 16 MB of a 32 MB chip twice. **If the second half of a dump is identical to the first, suspect addressing, not the firmware.**

```text
$ ls -l dump.bin
-rw-r--r-- 1 user user 33554432 dump.bin
$ cmp <(head -c 16777216 dump.bin) <(tail -c 16777216 dump.bin) && echo "halves identical"
halves identical
```

The same pattern appears when you've told flashrom the wrong chip with `-c`: a 4 MB chip read as an 8 MB one comes back as two identical copies. Check the JEDEC ID's capacity byte (the third byte, for example 17h = 2²³ bytes = 8 MB on many vendors' parts) against the dump size.

## 1.8 V parts

Many chips come in a 3.3 V and a 1.8 V version that differ by one letter: Winbond's W25Q...JV (3.3 V) and W25Q...JW (1.8 V), Macronix's MX25L (3.3 V) and MX25U (1.8 V), GigaDevice's GD25Q (3.3 V) and GD25LQ (1.8 V). A standard CH341A drives 3.3 V or more onto the data lines, which exceeds a 1.8 V chip's ratings.

| Option | Notes |
| --- | --- |
| A 1.8 V adapter for the CH341A | A small board with a regulator and level shifter; cheap and common |
| A programmer with adjustable I/O voltage | FT2232H-based tools with a VCCIO pin, Tigard, Bus Pirate 5, XGecu T48 |
| A Raspberry Pi through a level shifter | Works, but get the direction right |

Measure the chip's VCC pin (pin 8 on SOIC-8) before clipping on. [Logic levels and interfacing](lesson:electronics/logic-levels-and-interfacing) explains the risks.

## Unique IDs and security registers

Two small areas sit outside the main memory, and flashrom's normal read doesn't include them:

| Area | Size | What it's used for |
| --- | --- | --- |
| **Unique ID** (4Bh) | Typically 8–16 bytes, factory-set, read-only | Binding data to this chip: a firmware may derive an encryption key from it |
| **Security registers** (48h) | Typically 3 × 256 bytes, programmable once, lockable | Serial numbers, keys, calibration, anti-cloning data |

Both explain a puzzle you'll meet sooner or later: **a perfect copy of the flash won't boot on another chip.** If firmware encrypts its settings with a key derived from the unique ID, a clone has a different ID and the decryption fails. If it stores a key in a security register, the clone doesn't have it. Read them with a tool that can send raw SPI commands, such as a Bus Pirate, a Raspberry Pi with `spidev` or a short script on an FT2232H. Note what you find; both regions are worth including in an assessment's evidence.

## Driving flashrom

| Command | Purpose |
| --- | --- |
| `flashrom -p ch341a_spi` | Detect the chip |
| `flashrom -p ch341a_spi -c "W25Q64JV-.Q" -r dump.bin` | Read, choosing between several matching chip definitions |
| `flashrom -p ch341a_spi -r dump.bin && sha256sum dump.bin` | Read and fingerprint; repeat and compare |
| `flashrom -p ch341a_spi -v dump.bin` | Verify the chip against a file |
| `flashrom -p ch341a_spi --wp-status` | Show write-protection settings |
| `flashrom -p ft2232_spi:type=2232H,port=A,divisor=8 -r dump.bin` | An FT2232H at a slower clock (divisor sets the speed) |
| `flashrom -p linux_spi:dev=/dev/spidev0.0,spispeed=2000 -r dump.bin` | A Raspberry Pi's SPI at 2 MHz |
| `flashrom -p ch341a_spi --layout layout.txt -i config -r config.bin` | Read only one region defined in a layout file |

**Multiple definitions match.** flashrom often finds that several chips share a JEDEC ID and stops:

```text
Found Macronix flash chip "MX25L6405" (8192 kB, SPI) on ch341a_spi.
Found Macronix flash chip "MX25L6405D" (8192 kB, SPI) on ch341a_spi.
Found Macronix flash chip "MX25L6406E/MX25L6408E" (8192 kB, SPI) on ch341a_spi.
Multiple flash chip definitions match the detected chip(s): "MX25L6405", "MX25L6405D", "MX25L6406E/MX25L6408E"
Please specify which chip definition to use with the -c <chipname> option.
```

Match the definition to the full part number on the chip. For **reading**, any of them usually works; for **writing**, the right one matters because erase and protection details differ.

## Writing back safely

Sometimes an assessment needs a modified image on the device: a patched config, a different boot argument. The safe sequence is:

1. **Keep two verified reads** of the original, with matching hashes, somewhere safe.
2. **Change as little as possible** and keep sizes identical; check what checksums or signatures cover the area you changed.
3. **Check protection** (`--wp-status`) and clear it if you must, noting what it was.
4. **Write** with flashrom, which erases and programs only the blocks that differ, then **verify**.
5. **Restore** the original image when you're done, if the device must go back as it was.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Trusting a dump with identical halves | Missing half the chip | Check 4-byte addressing and the chip definition |
| Writing to a protected chip and not verifying | Believing a change was made when it wasn't | Always verify; check `--wp-status` |
| A 3.3 V programmer on a ...JW, MX25U or GD25LQ part | A damaged 1.8 V chip | Measure VCC; use a 1.8 V adapter |
| Ignoring the unique ID and security registers | A clone that doesn't boot, or a missed key | Read them separately and record them |
| Assuming /WP low means protected | Missing that quad mode disabled it | Check the QE bit |

## Going further

- **JEDEC JESD216** (SFDP) and **JESD252** (serial flash reset) define the shared behaviour.
- **flashrom's documentation** on write protection and layout files.
- **Winbond's W25Q64JV** and **Macronix's MX25L6433F** datasheets are good examples to read in full.
- Glossary: [JEDEC ID](term:jedec-id), [flashrom](term:flashrom), [SOIC clip](term:soic-clip).

## Recap

- SPI NOR chips share a command set: 9Fh for the ID, 03h to read, 05h for status, 06h before any write, 02h to program, 20h/D8h to erase.
- Programming only clears bits; erasing sets whole sectors back to FFh.
- BP, TB, SEC and CMP bits protect ranges from writes, never from reads; SRP and /WP lock the protection; QE turns /WP into a data line.
- SFDP lets tools handle unknown chips; 4-byte addressing is needed above 16 MB, and a dump with identical halves is a warning.
- 1.8 V variants differ by one letter; measure before clipping.
- The unique ID and security registers sit outside the main array and can make a clone fail to boot.
