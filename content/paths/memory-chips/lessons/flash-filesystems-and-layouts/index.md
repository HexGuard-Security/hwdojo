---
title: Flash filesystems and layouts
summary: How devices divide flash into partitions and where to find the map, the filesystems built for raw flash (SquashFS, JFFS2, UBI and UBIFS, YAFFS2) with their magic bytes and extraction tools, the U-Boot environment, and the append-only key-value logs that keep every old value of a setting.
minutes: 25
status: draft
---
## From bytes to files

A dump is just bytes until you know where each part starts and what format it's in. Flash isn't like a disk: it can't overwrite in place, it wears out, and (for NAND) it has bad blocks. So embedded systems use partition maps and filesystems designed around those limits. Once you recognise them, a dump turns into a bootloader, a kernel, a read-only root filesystem and a writable data area, and the writable area often turns out to hold far more history than the device's owner would expect.

## Finding the partition map

Raw flash has no partition table of its own in most devices. The layout lives somewhere else:

| Where | What it looks like |
| --- | --- |
| **The boot log** on the console | `Creating 5 MTD partitions on "spi0.0":` followed by `0x000000000000-0x000000040000 : "u-boot"` and so on |
| **The kernel command line** (`bootargs`) | `mtdparts=spi0.0:256k(u-boot),64k(u-boot-env),1536k(kernel),12m(rootfs),-(data)` |
| **The device tree** | A `partitions` node with `compatible = "fixed-partitions"` and one child per partition, with `reg = <offset size>` |
| **The U-Boot environment** | `mtdparts`, `bootcmd` and load addresses that reveal where the kernel is |
| **A vendor partition table** | Some vendors keep a small table in flash; its strings (partition names) are a giveaway |
| **On a running Linux system** | `/proc/mtd` lists partitions, sizes and names |

If none of those is available, binwalk's offsets plus the erase-block size (partitions almost always start on a block boundary: 64 KB on NOR, 128 KB or more on NAND) give a good guess.

```text
$ cat /proc/mtd
dev:    size   erasesize  name
mtd0: 00040000 00010000 "u-boot"
mtd1: 00010000 00010000 "u-boot-env"
mtd2: 00180000 00010000 "kernel"
mtd3: 00c00000 00010000 "rootfs"
mtd4: 00230000 00010000 "data"
```

## Filesystems built for flash

| Filesystem | Used on | Writable? | Magic bytes to look for | Extract with |
| --- | --- | --- | --- | --- |
| **SquashFS** | NOR, UBI volumes, eMMC partitions | No: compressed, read-only | `hsqs` (little-endian) or `sqsh` | `unsquashfs` (vendor forks sometimes need `sasquatch`) |
| **CramFS** | Older devices | No | `45 3D CD 28` | `cramfsck -x`, `binwalk -e` |
| **JFFS2** | NOR, small NAND | Yes: log-structured | `85 19` (0x1985 little-endian) at the start of each node | `jefferson` |
| **UBI** (volume layer) | NAND | Holds volumes | `UBI#` at the start of each erase block, `UBI!` in the volume header | `ubireader_extract_images`, `ubireader_display_info` |
| **UBIFS** | Inside UBI volumes | Yes | `31 18 10 06` | `ubireader_extract_files` |
| **YAFFS2** | NAND (older Android, some cameras) | Yes | None simple; object headers in each page, tags in the spare area | `yaffshiv`, `unyaffs` (needs the spare area) |
| **ext4** | eMMC, SD | Yes | `53 EF` at offset 0x438 | Mount read-only, or `debugfs` |
| **F2FS** | eMMC, SD (Android) | Yes | `10 20 F5 F2` at offset 0x400 | Mount read-only |
| **FAT** | SD, small partitions | Yes | `EB 3C 90` or `EB 58 90`, `55 AA` at 0x1FE | Mount read-only, `mtools` |
| **LittleFS** | Microcontroller flash | Yes: copy-on-write | The string `littlefs` in the superblock | `littlefs-python` and similar tools |
| **SPIFFS** | ESP8266 and ESP32 microcontroller flash | Yes | No fixed magic; pages with object indexes | `mkspiffs -u`, `spiffsimg` |

Kernels and bootloader images have magics too: a legacy **uImage** starts with `27 05 19 56`, and a **FIT image** or device tree with `D0 0D FE ED`. [Inside a firmware image](lesson:firmware-analysis/inside-an-image) covers carving them out.

### The common Linux layout

Many routers and IoT devices built on OpenWrt-style layouts combine two filesystems:

| Part | Filesystem | Role |
| --- | --- | --- |
| `rootfs` | SquashFS | The read-only system, identical on every unit |
| `rootfs_data` or `data` | JFFS2 (on NOR) or UBIFS (on NAND) | Settings, keys, logs: every change the owner made |
| Running system | **overlayfs** | Merges the two: writes go to the data partition |

A "factory reset" typically just erases the data partition and lets the device rebuild it. If the reset never ran, or ran on a different partition, the old data is still there.

## Log-structured filesystems keep history

JFFS2, UBIFS, YAFFS2 and LittleFS are **log-structured** or **copy-on-write**: they never overwrite data in place. Changing a file writes a new node or block with a higher version number and marks the old one obsolete. Garbage collection reclaims obsolete space later, only when it needs room.

That means a writable flash partition often contains **old versions of files**, and **deleted files**, until garbage collection gets to them. Extraction tools reconstruct the latest version of each file; to see the history, you look at the raw nodes:

- **JFFS2**: each data node has an inode number and a **version**; `jefferson` picks the highest version, but lower versions of the same inode are still in the dump. Carving them (search for 85 19 headers and decompress each node) recovers earlier contents.
- **UBIFS**: the journal and old index nodes can still hold previous data; forensic UBIFS tools can parse orphaned nodes.
- **YAFFS2**: each chunk's tags (in the spare area) carry a sequence number; older chunks of the same object are earlier versions.

For an assessment, old versions matter: a password the owner changed, a Wi-Fi network from a previous home, a cloud token that was rotated but is still valid.

## The U-Boot environment

U-Boot keeps its settings in its own small partition (or a sector of the bootloader partition). The format is simple:

| Offset | Content |
| --- | --- |
| 0 | CRC32 of the data (4 bytes, little-endian) |
| 4 | A flag byte, only in **redundant** environments (two copies; the flag says which is newer) |
| 4 or 5 | `name=value` strings, each ending in a zero byte, with an extra zero at the end; the rest is padding |

`strings` on the partition shows it at once: `bootcmd=`, `bootargs=`, `ethaddr=`, `serverip=` and any vendor variables (sometimes serial numbers, region codes or debug flags). `fw_printenv` (from U-Boot tools) reads it properly when given the offset and size in `/etc/fw_env.config`. Because the CRC covers the data, changing a variable means recomputing it. That also tells you why a hand-edited environment is ignored by the bootloader, which falls back to its built-in defaults.

## Key-value logs

Small devices often skip a filesystem and keep settings in a **key-value log** in a couple of flash sectors. You'll find them in ESP32 firmware (ESP-IDF's **NVS**), in Zephyr (**NVS** and **ZMS**), in vendor SDKs, and in microcontrollers that **emulate an EEPROM** in their own flash. They all follow the same idea, built around two flash rules: you can only change bits from 1 to 0, and only a whole-sector erase sets them back.

::figure[How a key-value log updates a record's state byte without an erase: each step clears one more bit. A record left in an intermediate state shows exactly where a power loss interrupted it.]{src="./state-bits.svg" alt="Four rows of eight bits. FF, free: all ones, erased flash. FE, being written: the lowest bit cleared after the header is written. FC, valid: two bits cleared after the data is written and committed. F8, superseded: three bits cleared when a newer record replaces it. Each step clears one more bit, which flash can do without an erase; power lost between steps leaves the state where it stopped."}

| Idea | How it's done | What it means in a dump |
| --- | --- | --- |
| **Append, don't overwrite** | A new value is written as a new record after the last one | Every value a key has had is there, oldest first |
| **State bytes or bitmaps** | Each record has state bits that only ever lose ones: free → writing → valid → superseded | You can see which record is current, which were replaced and which were interrupted |
| **Sequence numbers or counters** | Each record or sector carries an increasing number | The highest valid one wins |
| **CRCs** | Each record (or its header) has a checksum | Torn writes fail the check and are ignored |
| **Sector rotation** | When a sector fills, live records are copied to a fresh sector, and the old one is erased | Until it's erased, the old sector still holds every record, including superseded ones |

Reading one you've never seen before follows the same steps as any binary format:

1. **Find the sectors.** Look for a repeated header at sector boundaries (4 KB on most NOR flash), often with a magic string.
2. **Find the keys.** Settings names (`wifi_ssid`, `token`, `pin`) are usually stored in plain text.
3. **Line up records.** Compare the bytes just before each key: lengths that match the key and value sizes, counters that increase, and bytes that only take a few values (FF, FE, FC, F8) are the state.
4. **Work out the rule** for the current value: usually the valid record with the highest sequence number, in a sector that's still live.
5. **Check it against the device**, if you can: the value it shows or uses should match the record you picked.

The Lab at the end of this Path, [Read a wear-levelled config log](lab:config-log), is exactly this: five copies of a router's cloud token, and one rule for which is real.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Running extraction on the whole dump | Tools trip on neighbouring partitions | Carve each partition by the map first |
| Using stock `unsquashfs` on a vendor-modified SquashFS | "Unsupported compression" errors | Try `sasquatch` or binwalk's extractors |
| Trusting only the extracted files of JFFS2 or UBIFS | Missing old and deleted data | Look at raw nodes for history |
| Editing a U-Boot environment without fixing its CRC | The bootloader ignores it | Use `fw_setenv` or recompute the CRC |
| Taking the last record in a log as current | Picking an interrupted or superseded value | Check state, sequence and sector state |

## Going further

- **The Linux MTD documentation** and **UBI/UBIFS documentation** at linux-mtd.infradead.org.
- **ESP-IDF's NVS documentation** describes a real key-value log format in detail.
- **binwalk**, **unblob**, **jefferson** and **ubi_reader** for extraction.
- Glossary: [JFFS2](term:jffs2), [SquashFS](term:squashfs), [magic bytes](term:magic-bytes).

## Recap

- The partition map comes from the boot log, `mtdparts`, the device tree, the U-Boot environment or `/proc/mtd`; partitions start on erase-block boundaries.
- SquashFS is the read-only system; JFFS2 (NOR), UBI with UBIFS (NAND) and YAFFS2 hold writable data; each has magic bytes and an extraction tool.
- Log-structured and copy-on-write filesystems keep old versions and deleted files until garbage collection.
- The U-Boot environment is a CRC32 followed by `name=value` strings; changes need a new CRC.
- Key-value logs append records with state bits that only lose ones, sequence numbers and sector rotation: the current value is the highest valid record in a live sector, and the rest is history.
