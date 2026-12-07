---
title: eMMC and SD
summary: What's inside an eMMC (boot partitions, RPMB, the user area and its registers), how to read one in-system through four wires or in a socket, why a USB card reader only shows part of it, and how to image and explore what you get.
minutes: 25
status: draft
---
## Managed NAND

An **eMMC** is NAND flash and a controller in one BGA package. The controller does the hard parts of [raw NAND](lesson:memory-chips/raw-nand) itself: ECC, bad blocks and wear levelling. It presents the host with a clean block device that speaks the MMC protocol, the same family of protocol an SD card speaks. That makes eMMC much easier to read than raw NAND once you can reach it. It's in phones, tablets, TV boxes, cameras and NVRs, car head units, smart displays, and higher-end routers and industrial controllers, usually holding a full Linux or Android system.

An **SD card** is the removable cousin, and the easiest memory of all to read: take it out and image it. **UFS**, the faster successor to eMMC in phones and some cars, uses a high-speed serial interface that hobby tools can't read; this Lesson notes where it differs.

## What's inside

::figure[Left: the hardware partitions inside an eMMC, of which a USB card reader only shows the user area. Right: reading an eMMC in-system (ISP) in 1-bit mode with five connections.]{src="./emmc-partitions.svg" alt="Left, a stack of eMMC hardware partitions: BOOT1 (boot0), typically 4 MB; BOOT2 (boot1), typically 4 MB; RPMB, authenticated, typically 4 MB; optional general-purpose partitions GP1 to GP4; and the user data area, almost all of it, with a GPT or MBR partition table holding bootloaders, kernel, root filesystem, recovery, /data, logs and recordings. A note says the user area is the only part a USB card reader shows. Right, an eMMC on the board connected to a reader: CMD, CLK, DAT0, VCCQ to the reader's I/O level, and GND. Notes: CMD and DAT0 need pull-ups, usually on the board; match the reader's I/O level to VCCQ, 1.8 V or 3.3 V; keep the SoC off the bus by holding it in reset or powering only the eMMC (VCC and VCCQ); ISP points are test pads or vias found from board diagrams, continuity and a logic analyzer at boot."}

| Hardware partition | Typical size | Holds | Notes |
| --- | --- | --- | --- |
| **BOOT1 and BOOT2** (Linux: `mmcblk0boot0`, `mmcblk0boot1`) | 4 MB each (in multiples of 128 KB) | First-stage bootloaders; sometimes environment or keys | The SoC's boot ROM reads them directly; Linux makes them read-only by default |
| **RPMB** (replay-protected memory block) | 4 MB typical | Anti-rollback counters, DRM state, secure storage for a TEE | Reads and writes are authenticated with a key programmed once; you can't read meaningful data without it |
| **GP1–GP4** (general purpose) | Optional, set at manufacture | Vendor-specific data | Rarely used |
| **User data area** | Everything else | A partition table (GPT or MBR) and the operating system's partitions | The part every reader sees |

The eMMC also has registers that describe it:

| Register | Size | Tells you |
| --- | --- | --- |
| **CID** | 16 bytes | Manufacturer, product name, revision, **serial number**, manufacturing date |
| **CSD** | 16 bytes | Capacity and timing (older style) |
| **EXT_CSD** | 512 bytes | Boot and RPMB partition sizes, which boot partition is active, write-protection settings, the **device's own wear estimate** |

On a Linux system with a native MMC host, `mmc extcsd read /dev/mmcblk0` (from mmc-utils) prints the EXT_CSD. Fields such as `PARTITION_CONFIG` show which boot partition the SoC boots from, and `DEVICE_LIFE_TIME_EST` shows how worn the flash is.

## Reading an eMMC

There are three routes, from least to most invasive.

### 1. Through the device

If the device runs a bootloader you can reach on its console, `mmc` commands in U-Boot (`mmc dev`, `mmc part`, `mmc read`) read any part of it. That's the same approach as for SPI flash in [Reading chips on the board and off it](lesson:memory-chips/in-circuit-or-chip-off), with the same slow hex dump over a serial console.

### 2. In-system programming (ISP)

The MMC protocol works over a single data line (**1-bit mode**), so you need only five connections to read an eMMC that's still on the board:

| Signal | Function | Notes |
| --- | --- | --- |
| **CMD** | Commands and responses | Needs a pull-up (usually 10–50 kΩ on the board) |
| **CLK** | Clock from the host | 400 kHz during identification, then faster |
| **DAT0** | Data, in 1-bit mode | Needs a pull-up |
| **VCCQ** | The I/O supply: 1.8 V or 3.3 V | Your reader's I/O level must match it |
| **GND** | Ground |  |
| VCC (optional) | The NAND core supply, 3.3 V | Only if you power the eMMC yourself |

The hard part is finding these signals. eMMC balls are hidden under the chip, but boards often bring them to test points or vias nearby, for the factory's own programming:

- **Search** for an ISP diagram of the exact board; repair and phone-forensics communities publish many.
- **Look for pads near the eMMC** with pull-up resistors leading to them (CMD and DAT0 have pull-ups; CLK usually has a series resistor instead).
- **Probe at boot with a logic analyzer**: CLK starts at about 400 kHz while the SoC identifies the card; CMD shows short command and response frames; DAT0 stays quiet until the first block read.
- **Measure voltages**: VCCQ reads 1.8 V or 3.3 V, and VCC reads 3.3 V.

Then **keep the SoC off the bus**: hold it in reset, or don't power the board at all and supply only VCC and VCCQ to the eMMC. Connect the five lines to a reader. Common choices are an SD card reader with a breakout adapter (fine when VCCQ is 3.3 V), a reader or tool that supports 1.8 V I/O, or commercial ISP tools made for phone repair and forensics.

### 3. Chip-off

Remove the eMMC with hot air (see [Reading chips on the board and off it](lesson:memory-chips/in-circuit-or-chip-off)), clean the balls, and seat it in a **BGA-153/169 eMMC socket** that plugs into a USB reader or a programmer. It's the most reliable route, and the most destructive.

## The card-reader trap

A plain USB card reader is a USB mass-storage device: it shows the host only the **user data area**. It has no way to switch to BOOT1, BOOT2 or RPMB, so an image made through it is missing the bootloaders. That's often fine (the user area holds the operating system), but if you need the first-stage bootloader, use:

- a **native MMC/SD host controller** on a Linux system (many single-board computers have one on their SD slot), which exposes `mmcblk0boot0` and `mmcblk0boot1`; or
- a dedicated eMMC tool that can select partitions.

To read a boot partition on Linux with a native host:

```text
# echo 0 > /sys/block/mmcblk0boot0/force_ro      (only needed to write; reading works without it)
# dd if=/dev/mmcblk0boot0 of=boot0.bin bs=1M
# dd if=/dev/mmcblk0boot1 of=boot1.bin bs=1M
# dd if=/dev/mmcblk0 of=user.img bs=4M status=progress
```

Image every partition you can reach, and hash each file.

## Exploring the image

An eMMC or SD user-area image is a disk image, so ordinary forensic tools work:

| Step | Tools |
| --- | --- |
| List the partitions | `fdisk -l user.img`, `sgdisk -p user.img`, `mmls user.img` (The Sleuth Kit) |
| Identify filesystems | `file -s`, `blkid` on a loop device, binwalk on partitions without a table |
| Mount read-only | `losetup -P -r` then `mount -o ro` for ext4, FAT, f2fs |
| Android images | Partitions such as `system`, `vendor` and `userdata`; the latter is usually encrypted |
| Deleted data | The Sleuth Kit, PhotoRec, carving tools on unallocated space |

Common findings on embedded eMMC images: Wi-Fi credentials and cloud tokens in the data partition, SQLite databases, logs and crash dumps, recordings from cameras, update packages and their keys, and SSH or TLS private keys.

### When the data is encrypted

More devices now encrypt the data partition: **dm-crypt or LUKS** on Linux, **file-based encryption** (fscrypt) on Android, or a vendor scheme. The key usually lives in a secure element, a TEE, the SoC's fuses or the RPMB, not on the eMMC in readable form. You'll see high-entropy partitions with no recognisable filesystem. [Keys and storage](lesson:embedded-security/keys-and-storage) explains where keys live and what good designs do.

## SD cards

| Situation | What to do |
| --- | --- |
| A removable SD or microSD card | Image it with a card reader and `dd`, write-blocked if it's evidence |
| A soldered SD-NAND chip (an SD card in an LGA-8 package) | Treat it like eMMC: ISP on CMD, CLK, DAT0 |
| A card that refuses to read | SD cards support a password lock (CMD42); some devices set one. Check with a native host |
| A card in a device that ignores it once removed | It may be encrypted with a device-bound key (Android adoptable storage, some cameras) |

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Imaging through a USB card reader only | No BOOT1, BOOT2 or RPMB | Use a native host or an eMMC tool for those |
| A 3.3 V reader on 1.8 V VCCQ | Damage to the eMMC or a reader that can't talk to it | Measure VCCQ; use a 1.8 V-capable tool |
| Leaving the SoC running during ISP | Bus contention and failed reads | Hold reset, or power only the eMMC |
| Mounting an image read-write | Changed evidence; replayed journals | Always mount read-only, from a copy |
| Expecting to read RPMB | Nothing useful without its key | Note its size and that it exists |

## Going further

- **JEDEC JESD84-B51** (eMMC 5.1) defines the partitions, registers and commands.
- **mmc-utils** and the **Linux MMC subsystem documentation**.
- **The Sleuth Kit** and **Autopsy** for disk-image analysis.
- Glossary: [eMMC](term:emmc), [chip-off](term:chip-off).

## Recap

- eMMC is NAND with a controller that handles ECC, bad blocks and wear levelling; it speaks MMC, like SD.
- It has hardware partitions: BOOT1 and BOOT2 for bootloaders, RPMB for authenticated secure storage, and the user area with a normal partition table.
- CID, CSD and EXT_CSD registers give its identity, serial number, partition sizes, boot configuration and wear.
- Read it through the device's bootloader, in-system over CMD, CLK, DAT0, VCCQ and GND in 1-bit mode, or chip-off in a BGA socket.
- USB card readers only show the user area; a native MMC host reaches the boot partitions.
- Image every partition, hash it, and explore it read-only with disk tools; expect encrypted data partitions on newer devices.
