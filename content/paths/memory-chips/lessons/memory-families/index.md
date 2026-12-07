---
title: The memory families
summary: Tell EEPROM, NOR flash, NAND flash, eMMC, SD and UFS apart by their markings, packages and sizes, know what each one usually holds, and pick the right reading tool for each.
minutes: 20
status: draft
---
## Why the family matters

"Dump the flash" means very different jobs depending on the chip. An I2C EEPROM is read in a second with a cheap adapter and holds a few hundred bytes. An 8-pin SPI NOR flash takes a clip and a CH341A and holds the whole firmware. A 48-pin raw NAND needs a different programmer, gives you data mixed with error-correction bytes, and has blocks the factory marked as bad. An eMMC hides several partitions behind a controller and needs only four wires, if you can find them.

Identifying the family first tells you the tool, the interface, the voltage, what the dump will look like, and what's probably inside.

## The families at a glance

| Family | Interface | Typical sizes | Erase unit | Endurance | Common packages |
| --- | --- | --- | --- | --- | --- |
| **I2C EEPROM** | I2C (2 wires) | 128 B – 256 KB | None: byte-writable | ~1,000,000 writes | SOIC-8, TSSOP-8, SOT-23-5 |
| **SPI and Microwire EEPROM** | SPI or Microwire (3–4 wires) | 128 B – 512 KB | None: byte-writable | ~1,000,000 writes | SOIC-8, TSSOP-8 |
| **SPI NOR flash** | SPI, dual, quad | 512 KB – 256 MB | 4 KB sector, 32/64 KB block | ~100,000 cycles | SOIC-8, SOIC-16, WSON-8, BGA-24 |
| **Parallel NOR flash** | 8/16-bit address and data bus | 1 – 128 MB | 64–128 KB block | ~100,000 cycles | TSOP-48, TSOP-56, BGA |
| **SPI NAND flash** | SPI, quad | 128 MB – 1 GB | 128–256 KB block | 50,000–100,000 (SLC) | WSON-8, LGA-8 |
| **Raw parallel NAND** | 8-bit multiplexed bus | 128 MB – 8 GB+ | 128 KB – 4 MB block | 1,000–100,000 (TLC to SLC) | TSOP-48, BGA-63, BGA-132 |
| **eMMC** | MMC: CMD, CLK, 1/4/8 data lines | 4 – 512 GB | Managed: invisible | Managed | BGA-153, BGA-169 |
| **SD / microSD** | SD: CMD, CLK, 1/4 data lines | 1 GB – 1 TB | Managed | Managed | Card |
| **UFS** | High-speed serial (MIPI M-PHY) | 32 GB – 1 TB | Managed | Managed | BGA-153 |
| **FRAM / MRAM** | SPI or I2C | 2 KB – 4 MB | None | 10¹⁴ or more | SOIC-8, DFN |

**NOR** flash can be read byte by byte, at any address, quickly, so processors can run code straight from it ("execute in place"). **NAND** is denser and cheaper, but it's read in whole pages, has bad blocks and needs error correction. **eMMC**, **SD** and **UFS** are NAND with a controller in the same package that hides all of that behind a simple block device. That's why they're called **managed** NAND.

## What lives where

::figure[A typical layout of a 16 MB SPI flash in a router or camera. The parts written while the device runs, the settings overlay and the factory data, are where secrets and history accumulate.]{src="./flash-layout.svg" alt="A memory map from address 0. 0x000000: bootloader (U-Boot, a vendor loader, or the SoC's first stage). 0x040000: bootloader environment (bootargs, boot command, MAC address). 0x050000: kernel (uImage or FIT image, often compressed). 0x350000: root filesystem (SquashFS, read-only). 0xE50000: overlay or data (JFFS2 or UBIFS: settings, logs, user files). 0xFF0000: factory or ART (calibration, serial number, keys). A legend marks the bootloader, kernel and root filesystem as written at the factory or by updates, and the overlay and factory data as written while the device runs."}

| Chip | Usually holds | Worth looking for |
| --- | --- | --- |
| **Small EEPROM** next to a processor or connector | Settings, a MAC address, a serial number, calibration, counters | PINs, passwords, feature flags, licence bits, configuration that firmware trusts |
| **EEPROM on a module or cable** (SFP, HDMI, battery, printer cartridge) | Identity and capability data | Authentication data, counters (ink, charge cycles) |
| **SPI NOR**, 1–32 MB | The whole firmware of a router, camera or IoT device: bootloader, kernel, filesystem, settings | Everything in [Firmware analysis](path:firmware-analysis) |
| **SPI NOR**, small, next to a big SoC | Only the first-stage bootloader or a recovery image; the rest is on NAND or eMMC | Boot configuration, keys for later stages |
| **SPI NAND or raw NAND**, 128 MB – 1 GB | Linux firmware with UBI or JFFS2 filesystems; often two copies for A/B updates | Settings, logs, user data, update images |
| **eMMC** | A full Linux or Android system: several partitions, often gigabytes | Databases, logs, recordings, Wi-Fi credentials, tokens, keys |
| **MCU internal flash** | A microcontroller's firmware | Read over [SWD or JTAG](path:wired-interfaces) when not locked |
| **OTP and eFuses** inside the SoC | Keys, secure boot settings, lock bits | Usually not readable; [Embedded security](path:embedded-security) covers them |

The parts of the flash a device **writes while running** are the interesting ones. A read-only root filesystem is the same on every unit and can usually be downloaded from the vendor. The settings partition, the EEPROM and the eMMC's data partition are unique to your unit: credentials, pairing keys, logs, and often values that were "deleted" but are still there.

## Identifying a chip by its marking

Most memory chips carry a part number that starts with a recognisable prefix:

| Prefix (examples) | Family | Makers |
| --- | --- | --- |
| 24C, 24LC, 24AA, AT24, M24, BR24, FT24 | I2C EEPROM | Microchip, ST, Rohm, others |
| 93C, 93LC, 93AA | Microwire EEPROM | Microchip and others |
| 25LC, 25AA, AT25, M95 | SPI EEPROM | Microchip, ST |
| W25Q, W25X, MX25, GD25, EN25, S25FL, IS25, XM25, ZB25, BY25, P25Q | SPI NOR flash | Winbond, Macronix, GigaDevice, Eon, Infineon (Cypress, Spansion), ISSI, XMC, Zbit, Boya, Puya |
| W25N, GD5F, MX35, TC58CV, F50L | SPI NAND flash | Winbond, GigaDevice, Macronix, Kioxia, ESMT |
| K9F, H27U, MX30, S34ML, TC58NV, MT29F, F59L | Raw parallel NAND | Samsung, SK Hynix, Macronix, Infineon, Kioxia, Micron, ESMT |
| 29LV, 29GL, S29GL, 28F, MX29 | Parallel NOR | Infineon, Micron, Macronix |
| KLM, THGB, H26M, MTFC, SDIN, EMMC | eMMC | Samsung, Kioxia, SK Hynix, Micron, SanDisk, others |
| FM25, FM24, MB85RS, MB85RC | FRAM | Infineon (Cypress), Fujitsu |

Memory sizes in part numbers are usually in **bits**: a **W25Q128** is 128 Mbit (16 MB), a **24C256** is 256 Kbit (32 KB), and an **MT29F2G08** is 2 Gbit (256 MB). [How to read a datasheet](lesson:electronics/reading-a-datasheet) shows how to decode the rest of the part number.

Big BGA parts (eMMC, NAND, NOR in BGA) often carry only a short **FBGA code** or a manufacturer-specific marking instead of the part number. Micron, for instance, prints a five-character code you look up in its FBGA decoder. Search the marking together with the manufacturer's logo and the ball count.

## Packages

| Package | Pins or balls | Looks like | Usually | Reading in-circuit |
| --- | --- | --- | --- | --- |
| **SOIC-8**, 150 mil (3.9 mm) and 208 mil (5.3 mm) | 8 gull-wing legs | Small black rectangle | EEPROM, SPI NOR | Easy with a test clip |
| **TSSOP-8, MSOP-8** | 8 fine legs | Smaller rectangle | EEPROM | Fine clip or probes |
| **WSON-8 / USON-8** (6 × 5 or 8 × 6 mm) | 8 pads underneath, no legs | Flat square | SPI NOR and SPI NAND | Pogo-pin adapter, or chip-off |
| **SOIC-16** (300 mil) | 16 legs | Wider rectangle | Larger SPI NOR | 16-pin clip |
| **TSOP-48** | 48 legs on two long sides | Thin, wide rectangle | Raw NAND, parallel NOR | Possible with fine probes; usually chip-off and a socket |
| **BGA-24** (5 × 5 balls) | Balls underneath | Small square | SPI NOR | Test points only, or chip-off |
| **BGA-63, BGA-132** | Balls underneath | Square | Raw NAND | Chip-off and a socket |
| **BGA-153, BGA-169** (11.5 × 13 mm typical) | Balls underneath | Square, often near the SoC | eMMC | ISP test points, or chip-off |

The table's last column is the subject of [In-circuit or chip-off](lesson:memory-chips/in-circuit-or-chip-off).

## Choosing a reading tool

| Chip | Common tools | Notes |
| --- | --- | --- |
| I2C EEPROM | Bus Pirate, CH341A in I2C mode, a microcontroller, a Raspberry Pi's I2C | Address usually 0x50–0x57 |
| SPI EEPROM, SPI NOR | CH341A, FT2232H, Raspberry Pi, Bus Pirate, Tigard with flashrom | flashrom knows hundreds of chips |
| SPI NAND | Some flashrom forks, SNANDer, XGecu T48 or T56 | flashrom itself supports NOR only |
| Raw NAND | XGecu T48/T56, dedicated NAND readers, FPGA-based readers | Dumps include the spare area |
| eMMC | An SD card reader wired to ISP points, eMMC sockets and USB readers, commercial eMMC tools | Needs the right voltage on VCCQ |
| SD | Any card reader | Image it with `dd` |
| UFS | Specialist commercial tools | Beyond most hobby setups |

Whatever the tool, the rule from [Wired interfaces](path:wired-interfaces) still holds: **read twice and compare** before you trust a dump.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Treating a SOIC-8 SPI NAND like SPI NOR | flashrom doesn't recognise it, or reads garbage | Check the part number: W25N and GD5F are NAND |
| Expecting a 128 MB dump from a 128 Mbit chip | Confusion about whether the read finished | Divide bits by 8 |
| Ignoring the small chip next to the SoC | Missing the first-stage loader or boot keys | Dump every memory chip on the board |
| Reading only the root filesystem | Missing the unique, interesting data | Prioritise the parts the device writes |
| Assuming 3.3 V | Damaging a 1.8 V flash or eMMC | Check the datasheet and measure VCC |

## Going further

- **flashrom's supported hardware list** shows which chips and programmers work together.
- **Micron's FBGA and component marking decoder** resolves short BGA markings.
- The [EEPROM](term:eeprom), [SPI flash](term:spi-flash), [NAND flash](term:nand-flash) and [eMMC](term:emmc) glossary entries.

## Recap

- EEPROMs are small and byte-writable; NOR is random-access and holds code; NAND is dense, page-based and needs ECC; eMMC, SD and UFS are NAND behind a controller.
- Part number prefixes identify the family; sizes are in bits.
- The package decides whether you can read in-circuit: SOIC with a clip, WSON with pogo pins, TSOP and BGA usually off the board or through test points.
- The parts a device writes while running (settings, overlays, EEPROMs, eMMC data) hold the unique and interesting data.
- Match the tool to the family; flashrom covers SPI NOR, not NAND.
