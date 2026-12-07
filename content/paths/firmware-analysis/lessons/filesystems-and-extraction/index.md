---
title: "Filesystems and extraction"
summary: The filesystems embedded devices use, how to unpack each one into ordinary files, what to do when the standard tools fail, and how to find your way around the result.
minutes: 17
status: draft
---
## From a blob to files

The part of an image that matters most is usually its **root filesystem**: every program, script, web page and configuration file the device uses. Inside the image it's packed into a single compressed block. Unpacking it turns that block back into a directory of files you can read with ordinary tools. Most of a firmware analysis happens there.

Embedded devices use a small set of filesystems, chosen for the kind of flash they live on:

| Filesystem | Magic | Typical use | Unpack with |
| --- | --- | --- | --- |
| **SquashFS** | `hsqs` | Read-only root filesystem on NOR or NAND | `unsquashfs` |
| **JFFS2** | `85 19` | Writable data on NOR flash | `jefferson` |
| **UBI / UBIFS** | `UBI#` | Root and data on NAND flash | `ubi_reader` |
| **CramFS** | `45 3D CD 28` | Older read-only root filesystems | `cramfsck -x` |
| **cpio (initramfs)** | `070701` | A small root filesystem loaded into RAM, often inside the kernel | `cpio` |
| **ext4** | `53 EF` at offset 0x438 | Root and data partitions on eMMC and SD cards | `mount -o ro,loop` or `debugfs` |
| **YAFFS2** | No fixed magic | Older NAND devices, some Android | `unyaffs` |
| **Android sparse image** | `3A FF 26 ED` | Partition images in Android-style updates | `simg2img`, then mount |
| **SPIFFS, LittleFS, FAT** | Varies | Data partitions on microcontrollers such as ESP32 | `mkspiffs -u`, `littlefs-python`, `mtools` |

`binwalk -e` recognises all of them and runs the right tool for you. It's worth knowing the tools anyway: when the automatic route fails, you'll need them.

## SquashFS: the common case

Most Linux-based devices keep their root filesystem in [SquashFS](term:squashfs). It's read-only and compressed, which suits a product whose software only changes with a firmware update. Having carved it out (as in the previous Lesson) or found it inside binwalk's output, unpack it with:

```
unsquashfs -d rootfs rootfs.sqsh
```

That creates a `rootfs` directory holding the whole filesystem. `unsquashfs -s rootfs.sqsh` prints the filesystem's details first: its version, compression and block size.

SquashFS supports several compression methods: gzip, LZMA, XZ, LZO and Zstandard. Standard `unsquashfs` handles all the official ones. Some vendors, though, shipped **modified** SquashFS with their own compression tweaks or byte order, and the standard tool refuses them with a "bad magic" or decompression error. The community tool **sasquatch** is a patched `unsquashfs` that copes with many of those variants. Try it when the standard tool fails on something binwalk clearly recognised.

## JFFS2: writable data on NOR

[JFFS2](term:jffs2) is a log-structured filesystem: it writes changes as a series of nodes rather than updating files in place. It's used for the parts of NOR flash that change while the device runs, such as saved settings, logs and user data. The Python tool **jefferson** extracts it:

```
jefferson -d data data.jffs2
```

On a chip dump, the JFFS2 area is where the device's **own** configuration lives: the admin password someone set, Wi-Fi keys, paired accounts. A downloaded update doesn't have it, which is one more reason chip reads are worth the effort.

Because JFFS2 is a log, it may still contain **old versions** of files that were later changed or deleted. Extraction tools normally show only the newest one, but the older ones are still in the raw data and can turn up with `strings`.

## UBI and UBIFS: NAND devices

Devices with **NAND** flash, which is larger and cheaper but less reliable than NOR, usually use [UBI](term:ubi). UBI manages the raw flash, spreading writes evenly and stepping around bad blocks. It holds named **volumes**, and each volume holds a **UBIFS** filesystem (or sometimes a SquashFS image). The **ubi_reader** tools understand both layers:

```
ubireader_display_info nand.bin        # list the volumes
ubireader_extract_files -o out nand.bin
```

Raw NAND dumps read straight off the chip also contain **spare-area** bytes used for error correction. Those have to be removed before UBI tools will read the image. That's a step of its own, and the dump tool's documentation usually covers it.

## eMMC and disk-like images

Larger devices (set-top boxes, NVRs, cars' infotainment units, Android-based products) store firmware on **eMMC**, which behaves like a disk: it has a partition table (GPT or MBR) and ordinary filesystems such as ext4.

```
$ fdisk -l emmc.bin
Device       Start      End  Sectors  Size Type
emmc.bin1     8192   139263   131072   64M Linux filesystem   (boot)
emmc.bin2   139264  2236415  2097152    1G Linux filesystem   (rootfs)
emmc.bin3  2236416  7634943  5398528  2.6G Linux filesystem   (data)
$ sudo mount -o ro,loop,offset=$((139264*512)) emmc.bin /mnt/rootfs
```

Mount **read-only**, always, so nothing on your machine changes the evidence. `debugfs` and `7z` can list and extract ext4 contents without mounting at all. Partition names (in GPT) are worth recording: `boot_a`, `boot_b` and `misc` tell you about A/B updates and recovery.

## Microcontroller images

A microcontroller's firmware usually has no filesystem at all: it's one binary, code and data together, run straight from internal flash. Some do keep a small filesystem for web pages, certificates or settings (SPIFFS or LittleFS on ESP32, FAT on some others), in a separate partition described by a partition table near the start of flash. On ESP32, `esptool`'s image tools and the partition table at 0x8000 list them. The rest of a microcontroller image is a job for a disassembler, covered in the [Firmware reverse engineering](lesson:firmware-reverse-engineering/arm-thumb-basics) Path.

## Overlays: how the writable parts fit together

On many Linux devices the read-only SquashFS root and the writable JFFS2 or UBIFS area are combined at run time with **overlayfs**: the writable layer sits on top, so a changed `/etc/config/network` lives in the data partition and hides the original in the root filesystem. When you analyse a chip dump, look at both: the root filesystem shows the factory defaults; the overlay shows what this particular device changed.

## A worked example

```
$ binwalk -e camera.bin
DECIMAL       HEXADECIMAL     DESCRIPTION
0             0x0             uImage header, ... "U-Boot"
262144        0x40000         uImage header, OS: Linux, ... "Linux-3.10.14"
2359296       0x240000        Squashfs filesystem, little endian, version 4.0, compression:xz
6553600       0x640000        JFFS2 filesystem, little endian
$ ls _camera.bin.extracted/
240000.squashfs  640000.jffs2  squashfs-root  jffs2-root
$ ls squashfs-root
bin  dev  etc  lib  mnt  opt  proc  root  sbin  sys  tmp  usr  var
$ ls jffs2-root/fs_1
config  wpa_supplicant.conf  users.db  cloud.ini
```

In two minutes: the firmware's programs in `squashfs-root`, and this camera's own Wi-Fi settings, user database and cloud configuration in the JFFS2 area. The next Lesson searches both.

## Repacking, for your own tests

Sometimes you want to change a file and run the modified firmware on your own device, for example to enable a debug service while you study it. Rebuild with the **same parameters** as the original (`unsquashfs -s` shows compression, block size and options; `mksquashfs` takes them), keep the size within the partition, and fix any headers and checksums around it. Then two things decide whether the device accepts it: whether its bootloader or updater checks a **signature** (see [Encrypted and signed images](lesson:firmware-analysis/encrypted-and-signed-images)), and whether you can write it back (see [SPI and flash chips](lesson:wired-interfaces/spi-flash)). Keep your verified original dump before trying.

## When extraction goes wrong

- **Nothing extracts, and the entropy is flat and high:** the filesystem may be encrypted. See the previous Lesson.
- **"Bad magic" or "unknown compression":** try sasquatch for SquashFS, check the byte order, and check you cut the part out at exactly the right offset. One byte early or late is enough to break it.
- **Some files are missing or empty:** an extraction may skip device nodes and special files it can't create without root. That's harmless for analysis.
- **UBI tools fail on a raw NAND dump:** the spare-area (OOB) bytes are still interleaved with the data; remove them first.
- **Extracted SquashFS has the wrong byte order:** big-endian images (`sqsh` magic) need a tool or option that supports them.
- **binwalk extracts dozens of tiny "files" from a single region:** false-positive signatures inside compressed data; ignore them and work from the parts that fit the map.

Extract images inside a **virtual machine or container**, not on your main system. Firmware is untrusted input, and extraction tools have had bugs where a crafted image writes files outside the target directory. Some images also contain absolute symbolic links, such as `/etc/passwd` → `/tmp/passwd`, which point into **your** system if you follow them carelessly. Use `ls -l` and read link targets before opening files through them.

## Finding your way around

An unpacked root filesystem looks like a small Linux system:

- **`/bin`, `/sbin`, `/usr/bin`**: programs. On small devices many of them are links to one program, [BusyBox](term:busybox), which provides compact versions of the standard commands.
- **`/etc`**: configuration, start-up scripts, the user list (`passwd`) and often password hashes (`shadow`).
- **`/www`, `/web` or `/usr/share/www`**: the device's web interface, with its pages, scripts and CGI programs.
- **`/lib`, `/usr/lib`**: shared libraries, whose file names carry version numbers.
- **`/var`, `/tmp`**: usually empty or links to RAM, because they're filled in at run time.

One quick command tells you what processor the device uses, which matters for everything you do with its programs later:

```
file rootfs/bin/busybox
rootfs/bin/busybox: ELF 32-bit MSB executable, MIPS, MIPS32 rel2 version 1 (SYSV), dynamically linked, interpreter /lib/ld-uClibc.so.0, stripped
```

Here that means a 32-bit, big-endian ("MSB") MIPS processor running uClibc, a C library common on small devices.

## Going further

- Extract the same product's firmware from two versions and diff the two root filesystems (`diff -r`): it's the fastest way to see what an update changed.
- Read the overlay setup in a device's init scripts to see exactly which directories are writable.

## Recap

- Root filesystems are usually SquashFS (`unsquashfs`). Writable data is JFFS2 on NOR (`jefferson`) or UBIFS inside UBI on NAND (`ubi_reader`).
- `binwalk -e` automates extraction. Know the individual tools for when it fails, and try sasquatch for vendor-modified SquashFS.
- A chip dump's JFFS2 area holds the device's own settings, and sometimes old versions of them.
- Extract inside a VM or container, and be careful with absolute symbolic links.
- `/etc`, the web directory and `file` on BusyBox are the first places to look.
- eMMC images have partition tables and ext4: mount read-only with an offset. Microcontroller images usually have no filesystem.
- Overlays combine the read-only root with a writable layer; a chip dump's overlay shows what this device changed.
