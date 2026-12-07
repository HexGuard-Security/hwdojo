---
title: "What's inside a firmware image"
summary: How a firmware image is laid out, how to recognise its parts by their magic bytes, how binwalk finds them, and how entropy tells compressed data from encrypted.
minutes: 17
status: draft
---
## One file, several parts

A firmware image looks like one opaque blob, but it's almost always several separate pieces laid end to end. A typical image for a Linux-based router or camera holds, in order:

1. **A [bootloader](term:bootloader)**, such as [U-Boot](term:u-boot), which starts first and loads the rest.
2. **Settings**: a small area holding the bootloader's environment and the device's configuration.
3. **The kernel**, usually compressed, often wrapped in a small header that tells the bootloader how to load it.
4. **The root filesystem**: the programs, scripts and configuration files, almost always compressed into a read-only format such as SquashFS.
5. **A writable area** for data that changes at run time, often using a different filesystem.

Downloaded updates usually contain only the kernel and the root filesystem, sometimes behind a vendor's own header.

::figure[A typical 8 MiB SPI flash image, and its entropy: how random the data looks at each offset. Compressed parts sit near the top; code, text and empty space sit lower.]{src="./layout.svg" alt="Top: a bar showing an 8 MiB image: bootloader and settings up to 0x50000, the kernel from 0x50000, the root filesystem (SquashFS) from 0x180000, a data area from 0x700000, then empty space. Bottom: the entropy under the same bar. It is medium over the bootloader, low over the settings, close to 1 over the compressed kernel and root filesystem, drops to 0 over the padding at the end of the root filesystem partition, is medium over the data area, and 0 over the empty space."}

## Magic bytes

Most file formats start with a fixed sequence of bytes, called [magic bytes](term:magic-bytes) or a signature, so software can recognise them. Firmware is no exception, and recognising a few signatures gets you a long way:

| Bytes (hex) | What it is |
| --- | --- |
| `27 05 19 56` | U-Boot image header (uImage), 64 bytes, wrapping a kernel or ramdisk |
| `68 73 71 73` | SquashFS filesystem, little-endian; reads as `hsqs` |
| `85 19` or `19 85` | JFFS2 filesystem node |
| `55 42 49 23` | UBI volume, used on NAND flash; reads as `UBI#` |
| `1F 8B` | gzip compressed data |
| `5D 00 00` | LZMA compressed data (a common choice for kernels) |
| `FD 37 7A 58 5A 00` | XZ compressed data; reads as `7zXZ` after the first byte |
| `7F 45 4C 46` | ELF executable; reads as `ELF` after the first byte |
| `D0 0D FE ED` | Device tree blob, which describes the board's hardware |

Look at an image with a hex viewer such as `xxd image.bin | less` or `hexdump -C`. The start of each part is often aligned to a round offset, such as a multiple of 64 KiB, and padded with `FF` up to it, so the parts stand out.

## Letting binwalk look

Searching by hand is slow. [binwalk](term:binwalk) scans a file for hundreds of known signatures and lists each one it finds, with its offset:

```
$ binwalk router.bin
DECIMAL     HEXADECIMAL   DESCRIPTION
0           0x0           U-Boot version string, "U-Boot 2014.07"
327680      0x50000       uImage header, OS: Linux, image name: "Linux Kernel"
327744      0x50040       LZMA compressed data, dictionary size: 8388608 bytes
1572864     0x180000      Squashfs filesystem, little endian, version 4.0,
                          compression:xz, size: 5242880 bytes
7340032     0x700000      JFFS2 filesystem, little endian
```

Read that as a map. The bootloader sits at the start, and the gap before 0x50000 is its settings area, which binwalk has no signature for. The kernel's uImage header is at 0x50000, with the compressed kernel itself 64 bytes later, straight after the header. The root filesystem is at 0x180000 and the writable area at 0x700000. That is the layout in the figure above.

Two cautions:

- **False positives.** A short signature like `1F 8B` will appear by chance inside other data. A hit in the middle of a compressed region, with a nonsense size, is usually noise. Trust results that line up with the image's structure, and check the ones that don't.
- **binwalk shows what it recognises.** A vendor's own header, or data in a format binwalk doesn't know, shows up as a gap. Look at those offsets in a hex viewer.

## Reading a header by hand

Headers are small and documented, and decoding one teaches you what the tools do. Here's the uImage header at 0x50000 from the example:

```
$ xxd -s 0x50000 -l 64 router.bin
00050000: 2705 1956 a3f1 92c4 6420 b7f2 0012 c4b0  '..V....d ......
00050010: 8000 0000 8000 0000 5e3b 01d2 0505 0203  ........^;......
00050020: 4c69 6e75 7820 4b65 726e 656c 0000 0000  Linux Kernel....
00050030: 0000 0000 0000 0000 0000 0000 0000 0000  ................
```

| Offset | Bytes | Field | Value |
| --- | --- | --- | --- |
| 0x00 | `27 05 19 56` | Magic | uImage |
| 0x04 | `a3 f1 92 c4` | Header CRC32 | Checks these 64 bytes |
| 0x08 | `64 20 b7 f2` | Timestamp | Seconds since 1970: the build date |
| 0x0C | `00 12 c4 b0` | Data size | 1,230,000 bytes of kernel after the header |
| 0x10 | `80 00 00 00` | Load address | Where the bootloader copies it in RAM |
| 0x14 | `80 00 00 00` | Entry point | Where it jumps |
| 0x18 | `5e 3b 01 d2` | Data CRC32 | Checks the kernel |
| 0x1C | `05` | OS | 5 = Linux |
| 0x1D | `05` | Architecture | 5 = MIPS |
| 0x1E | `02` | Type | 2 = kernel |
| 0x1F | `03` | Compression | 3 = LZMA |
| 0x20 |  | Name | "Linux Kernel", 32 bytes |

All values are big-endian. Two things to take away: the header tells you the **architecture** and **load address** (both needed to disassemble the kernel), and it carries only **CRCs**, which detect accidents but not tampering: anyone can rebuild a valid uImage. Signed formats (FIT images with signatures, vendor-signed packages) are different, and the [Encrypted and signed images](lesson:firmware-analysis/encrypted-and-signed-images) Lesson covers them.

## Finding the partition table

binwalk finds parts by their contents; the device finds them by a **partition table**. Finding it confirms your map and names each region:

- **The kernel command line**, in the bootloader's environment or the boot log, often carries `mtdparts=spi0.0:192k(u-boot),64k(u-boot-env),64k(factory),15872k(firmware),64k(config)`.
- **The device tree** (search for `D0 0D FE ED`, then decompile it with `dtc -I dtb -O dts`) often lists flash partitions with names, offsets and sizes.
- **Vendor tables**: a few hundred bytes near the start of flash with partition names in ASCII.
- **The boot log** prints the partitions the kernel created (see [Finding and talking to a UART console](lesson:wired-interfaces/uart-consoles)).

## Which processor is it for?

You need the CPU architecture to run or disassemble anything:

| Clue | How |
| --- | --- |
| ELF files | `file busybox` prints the architecture, e.g. "ELF 32-bit LSB executable, ARM, EABI5" |
| uImage header | The architecture byte, as above |
| Strings | Toolchain names such as `mipsel-openwrt-linux`, `arm-linux-gnueabi`, kernel config strings |
| Opcode scan | `binwalk -A` (or `--opcodes`) looks for common instruction patterns of each architecture |
| Microcontroller images | A vector table at the start: a RAM address followed by odd code addresses suggests ARM Cortex-M (see [Loading a raw image into Ghidra](lesson:firmware-reverse-engineering/loading-into-ghidra)) |

Endianness matters too: MIPS devices come in both big-endian (`mips`) and little-endian (`mipsel`) flavours, and SquashFS signatures appear reversed (`sqsh` rather than `hsqs`) on big-endian images.

## Entropy: compressed or encrypted?

[Entropy](term:entropy) measures how unpredictable data is, on a scale from 0 (the same byte repeated) to 1 (every byte equally likely, like random noise). Different kinds of data have recognisable levels:

- **Empty space** (`FF` or `00` padding) sits at **0**.
- **Text and configuration** sit low, because letters and spaces repeat.
- **Machine code** sits in the middle.
- **Compressed and encrypted data** both sit **close to 1**.

`binwalk -E image.bin` draws an entropy graph across the file. Use it with the signature scan to tell two very different situations apart:

- **High entropy, with a signature at its start** (LZMA, XZ, SquashFS): compressed data. Tools can unpack it.
- **High entropy across the whole image, with no signatures and no readable strings**: probably **encrypted**. You can't unpack it until you find the key, which usually lives in the bootloader or the previous firmware version, or you get the image decrypted from the device's memory another way.

A gentle curve with dips and steps is a good sign. A flat line near 1 from start to end is not.

## Carving out a part

Once you know where a part starts and how long it is, you can cut it out with `dd`. For the SquashFS in the example above:

```
dd if=router.bin of=rootfs.sqsh bs=1 skip=$((0x180000)) count=5242880
```

This copies 5,242,880 bytes, the size binwalk reported, starting 0x180000 bytes into the file. `binwalk -e router.bin` does the same for every part it recognises, and tries to unpack them too. Doing it by hand at least once teaches you what binwalk is doing, and helps when its automatic extraction gets something wrong.

## Tools

| Tool | Use |
| --- | --- |
| binwalk | Signature scan, entropy (`-E`), extraction (`-e`), opcode scan (`-A`) |
| unblob | An extraction tool that handles many formats and reports unknown regions clearly |
| `xxd`, `hexdump -C`, a GUI hex editor | Reading headers and gaps by hand |
| `dd` | Cutting out parts by offset and size |
| `strings -n 8 -t x` | Text with its offset, to place it on the map |
| `dtc` | Decompiling device tree blobs |
| `file` | Identifying extracted files and ELF architectures |

## Going further

- Pick a firmware image and draw its map by hand from `xxd` and `strings -t x` before running binwalk; then compare.
- Read the U-Boot source's `image.h` for the full list of OS, architecture, type and compression codes.

## Recap

- An image is several parts end to end: bootloader, settings, kernel, root filesystem and a writable area.
- Magic bytes identify each part. binwalk scans for them and gives you a map with offsets.
- Entropy shows compressed and encrypted data near 1. Signatures and strings tell you which it is.
- Cut parts out with `dd` using the offsets and sizes, or let `binwalk -e` do it.
- Headers such as uImage give the architecture, load address and sizes, protected only by CRCs.
- The partition table (kernel command line, device tree, boot log) names every region.
