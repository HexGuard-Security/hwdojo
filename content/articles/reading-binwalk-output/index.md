---
title: What binwalk's output is telling you
summary: Read a binwalk scan like a map, tell real findings from coincidences, and know what to do with the gaps it can't explain.
status: draft
cover: ./cover.svg
coverAlt: A binwalk scan with offsets on the left and descriptions on the right, and the same results drawn underneath as a bar of the image’s parts with the gaps marked
related:
  - lesson:firmware-analysis/inside-an-image
  - lesson:firmware-analysis/filesystems-and-extraction
  - term:binwalk
  - term:magic-bytes
  - term:entropy
---
[binwalk](term:binwalk) is usually the first tool anyone runs on a firmware image, and its output can look like a confident list of facts. It isn't quite that. It's a list of places where a known pattern of bytes, a [signature](term:magic-bytes), appears, with binwalk's best reading of what follows. Most lines are right. Some are coincidences. And anything it doesn't recognise isn't listed at all. Knowing which is which is the skill.

## Read it as a map

Take a scan of a router image:

```
DECIMAL       HEXADECIMAL     DESCRIPTION
--------------------------------------------------------------------------------
0             0x0             U-Boot version string, "U-Boot 2018.03"
262144        0x40000         uImage header, header size: 64 bytes, data size:
                              1734512 bytes, OS: Linux, CPU: MIPS, image name: "Linux Kernel Image"
262208        0x40040         LZMA compressed data, properties: 0x6D, dictionary size: 8388608 bytes
2097152       0x200000        Squashfs filesystem, little endian, version 4.0,
                              compression:xz, size: 9437184 bytes, 1873 inodes
14680064      0xE00000        JFFS2 filesystem, little endian
```

Read the offsets in order and sketch the image:

- **0x0**: the bootloader, [U-Boot](term:u-boot).
- **0x40000**: a kernel image header. The **data size** says the kernel takes about 1.7 MB, so, counting from where the data starts at 0x40040, it ends near 0x1E77B0. The LZMA line 64 bytes later is the kernel itself, just after its header, which is exactly what you'd expect.
- **0x200000**: the root filesystem, [SquashFS](term:squashfs), 9 MiB, so it ends at 0xB00000.
- **0xE00000**: a [JFFS2](term:jffs2) area, the device's writable settings.

Notice what the sizes give you: the space between the kernel's end and 0x200000, and between the SquashFS's end and 0xE00000, isn't accounted for. That's normal. Parts start on round boundaries, and the gaps are usually padding, which [entropy](term:entropy) will confirm. But it's worth a look.

## Telling real findings from coincidences

A signature is a few bytes. In several megabytes of compressed data, short patterns turn up by chance. Signs that a line is noise:

- **It falls inside a region already explained.** A "gzip compressed data" hit at 0x5A3F21, in the middle of the XZ-compressed SquashFS, is almost certainly two bytes that happen to be `1F 8B`.
- **Its details are nonsense.** A filesystem claiming a size larger than the whole image, a date in 1970 or 2106, an "image name" of random characters.
- **It's at an odd offset.** Real parts usually start at round numbers, such as multiples of 0x1000 or 0x10000. A "header" at 0x3E7B is suspect.

Signs that a line is real: it's at a round offset, its size fits before the next part, and its description is self-consistent. When unsure, look at the bytes yourself with `xxd -s 0x200000 -l 64 image.bin`.

## The lines that aren't there

binwalk lists only what it recognises. Everything else is silence, and silence can mean several things:

- **Padding**: `FF` or `00` up to the next boundary. Harmless.
- **A vendor's own format**: a header or container binwalk has no signature for. Look at the start of the gap in a hex viewer for a magic value, a version string or a model name.
- **Encrypted data**: no signatures at all, high entropy throughout. Run `binwalk -E image.bin` to draw the entropy. A flat line near the top across a large region, with no signatures inside it, is the classic sign.
- **Raw code or data** for a microcontroller, which has no file-format header to find.

A scan of a whole image that finds **nothing**, or only a few scattered coincidences, usually means the image is encrypted or wrapped in a vendor format. It doesn't mean the file is broken.

## Extracting

`binwalk -e image.bin` carves out every part it recognises and runs the matching tool on each, leaving the results in a folder named after the image. Two habits help:

- **Check what it extracted against your map.** If the SquashFS didn't unpack, carve it yourself with `dd` using the offset and size from the scan, and run `unsquashfs` on it directly; the error message will be clearer.
- **Extract in a virtual machine or container.** Firmware is untrusted input, and extraction tools have had bugs that write outside their folder.

## A quick routine

1. `binwalk image.bin`: sketch the layout from the offsets and sizes.
2. Strike out lines that are inside other parts or have nonsense details.
3. `binwalk -E image.bin`: check that the gaps are padding, and that nothing large is suspiciously random.
4. Look at unexplained gaps with `xxd`.
5. `binwalk -e image.bin`, then confirm the important parts extracted, carving them by hand where they didn't.

[What's inside a firmware image](lesson:firmware-analysis/inside-an-image) covers the signatures and entropy behind all this, and [Filesystems and extraction](lesson:firmware-analysis/filesystems-and-extraction) picks up once the root filesystem is out.
