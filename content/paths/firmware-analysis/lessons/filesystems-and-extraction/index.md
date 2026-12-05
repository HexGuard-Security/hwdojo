---
title: "Filesystems and extraction"
summary: The filesystems embedded devices use, how to unpack each one into ordinary files, what to do when the standard tools fail, and how to find your way around the result.
minutes: 8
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

## When extraction goes wrong

- **Nothing extracts, and the entropy is flat and high:** the filesystem may be encrypted. See the previous Lesson.
- **"Bad magic" or "unknown compression":** try sasquatch for SquashFS, check the byte order, and check you cut the part out at exactly the right offset. One byte early or late is enough to break it.
- **Some files are missing or empty:** an extraction may skip device nodes and special files it can't create without root. That's harmless for analysis.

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

## Recap

- Root filesystems are usually SquashFS (`unsquashfs`). Writable data is JFFS2 on NOR (`jefferson`) or UBIFS inside UBI on NAND (`ubi_reader`).
- `binwalk -e` automates extraction. Know the individual tools for when it fails, and try sasquatch for vendor-modified SquashFS.
- A chip dump's JFFS2 area holds the device's own settings, and sometimes old versions of them.
- Extract inside a VM or container, and be careful with absolute symbolic links.
- `/etc`, the web directory and `file` on BusyBox are the first places to look.
