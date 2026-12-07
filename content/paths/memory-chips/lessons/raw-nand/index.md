---
title: Raw NAND flash
summary: How NAND is organised into pages, blocks and spare areas, why it needs error correction and has bad blocks from the factory, how parallel and SPI NAND are read, and how to turn a raw dump with spare bytes into an image you can analyse.
minutes: 25
status: draft
---
## NAND is not a big NOR

Once firmware outgrows 16 or 32 MB, devices move to NAND flash: cheaper per byte, much denser, and much messier. A NOR chip gives you exactly what was written, at any address. A NAND chip:

- is read and programmed in **pages** and erased in **blocks**;
- stores extra **spare bytes** beside every page, which a raw read includes;
- flips bits over time, so data is stored with **error-correcting codes** (ECC);
- ships from the factory with **bad blocks**, and develops more as it wears.

A dump of raw NAND is therefore not a file system image. It's data, ECC and metadata interleaved, with holes where the bad blocks are. This Lesson shows how to read it and turn it into something [Firmware analysis](path:firmware-analysis) tools understand.

## Pages, blocks and the spare area

::figure[The geometry of a common 1 Gbit SLC NAND chip, and how a raw dump interleaves each page's data with its spare (OOB) area.]{src="./nand-geometry.svg" alt="A block of 64 pages; each page is 2,048 data bytes plus 64 spare bytes. Byte 0 of the first page's spare area is the bad-block marker. The spare area also holds ECC bytes for the page's data and filesystem metadata (YAFFS2, some vendor layouts). A block is 64 pages, or 128 KB of data, and erase works on whole blocks. Below, a raw dump interleaves data 0, oob, data 1, oob, data 2, oob, and so on. 1,024 blocks × 64 pages × 2,112 bytes is 138,412,032 bytes raw, of which 134,217,728 are data. Strip every 64-byte spare area, after applying ECC, to get the image the filesystem sees."}

| Term | Meaning | Typical values |
| --- | --- | --- |
| **Page** | The unit of reading and programming | 2 KB, 4 KB, 8 KB, 16 KB of data |
| **Spare area** (OOB, out-of-band) | Extra bytes after each page | 64 B per 2 KB page; 128–224 B per 4 KB page; more on MLC and TLC |
| **Block** | The unit of erasing | 64–256 pages: 128 KB to several MB |
| **Plane, LUN, die** | Larger divisions for parallelism | Matter for performance, rarely for dumping |
| **SLC, MLC, TLC** | 1, 2 or 3 bits stored per cell | SLC is the most reliable: common in routers, cameras and industrial gear; MLC and TLC need much stronger ECC |

**Worked example.** A Micron MT29F1G08 or similar 1 Gbit SLC chip has 2,048 + 64 bytes per page, 64 pages per block and 1,024 blocks:

```text
data:  1,024 × 64 × 2,048 = 134,217,728 bytes  (128 MiB)
raw:   1,024 × 64 × 2,112 = 138,412,032 bytes  (132 MiB)
```

If your programmer gives you a 132 MiB file, it included the spare area. If it gives 128 MiB, it either skipped the spare area or (on some tools) let you choose.

## Error correction

Every NAND read can come back with a few bits flipped, more as the chip ages or the data sits for years. The device writes **ECC** bytes into the spare area (or, in some controllers, into the page itself) and corrects errors on every read.

| ECC scheme | Corrects | Where you meet it |
| --- | --- | --- |
| Hamming | 1 bit per 256 or 512 bytes | Old SLC NAND and old Linux software ECC |
| BCH-4, BCH-8, BCH-16… | 4, 8, 16 … bits per 512 or 1,024 bytes | Most SoC NAND controllers for SLC |
| LDPC | Many bits, with soft information | MLC and TLC in SSDs and managed NAND |
| On-die ECC | Done inside the chip, invisible to the host | Most SPI NAND and some newer parallel SLC chips |

Two consequences for you:

- **Two raw reads may not match exactly.** Unlike NOR, a few flipped bits between reads is normal. Compare reads page by page: a handful of single-bit differences means NAND being NAND; whole pages differing means a wiring or timing problem.
- **Correct before you strip.** If you throw the spare area away first, you've thrown away the ECC that would have fixed those bits. For a few bit flips in a compressed filesystem, that can make the difference between extracting it and getting a decompression error. To apply ECC you need the controller's exact scheme and layout, which usually comes from the SoC's Linux driver or bootloader source.

## Bad blocks

NAND chips leave the factory with some blocks already unusable. The datasheet guarantees a minimum number of good ones (for example, at least 1,004 of 1,024). Bad blocks are marked by a **non-FFh byte** at a defined place in the spare area, usually **byte 0 of the spare area in the first page** of the block (some chips also mark the second or last page).

```python
# List factory-marked bad blocks in a raw dump (2 KB pages, 64-byte spare, 64 pages per block).
PAGE, OOB, PAGES = 2048, 64, 64
raw = open("raw.bin", "rb").read()
step = (PAGE + OOB) * PAGES
for block in range(len(raw) // step):
    marker = raw[block * step + PAGE]  # byte 0 of the first page's spare area
    if marker != 0xFF:
        print(f"bad block {block} (data offset 0x{block * PAGES * PAGE:08x})")
```

How software deals with bad blocks matters when you rebuild an image:

| Strategy | What it means for a dump |
| --- | --- |
| **Skip bad blocks** (common in bootloaders writing a kernel) | Data continues in the next good block, so the stored image is shifted by one block for each bad block before it. Remove bad blocks to reassemble it |
| **Bad block table (BBT)** | Linux MTD can keep a table in the last blocks of the chip, with signatures `Bbt0` and `1tbB`. It tells you which blocks to ignore |
| **UBI** | Handles bad blocks itself: each block carries a header saying which logical block it is, so a dump with bad blocks left in place still works with UBI tools |

## Reading parallel NAND

Parallel NAND uses a shared 8-bit bus for commands, addresses and data, with a few control lines:

| Signal | Function |
| --- | --- |
| I/O0–I/O7 | Commands, addresses and data |
| CLE | Command latch enable: the byte on I/O is a command |
| ALE | Address latch enable: the byte on I/O is part of an address |
| /CE | Chip enable |
| /RE, /WE | Read and write strobes |
| R/B | Ready/busy: low while the chip is working |
| /WP | Write protect |

Most TSOP-48 NAND chips share the ONFI-standard pinout, so one socket fits many. Two commands identify a chip: **Read ID (90h)** returns manufacturer and device bytes, and **Read Parameter Page (ECh)** returns an ONFI table (starting with the letters `ONFI`) that gives the page, spare and block sizes. A reader uses these to size the dump correctly.

| Tool | Notes |
| --- | --- |
| Universal programmers (XGecu T48, T56 and similar) with a TSOP-48 adapter | The common choice; let you choose whether to include the spare area |
| Dedicated NAND readers and FPGA-based tools | Faster, handle BGA NAND with the right socket |
| Reading through the device's U-Boot (`nand dump`, `nand read`) | No chip-off; output includes or excludes OOB depending on the command |
| A Linux shell on the device (`nanddump` from mtd-utils) | Dumps an MTD partition with or without OOB; only where you're authorised to use that access |

## SPI NAND

SPI NAND puts NAND behind an SPI interface in an 8-pin package (WSON-8 and some SOIC-like ones), with a command set that differs from SPI NOR:

| Step | Command | What it does |
| --- | --- | --- |
| Load a page into the chip's cache | 13h + page address | The chip reads the page (with on-die ECC applied, if enabled) into its internal buffer |
| Wait | 0Fh (Get Feature) on the status register | Poll until the busy bit clears; the ECC status bits say how many errors were corrected |
| Read from cache | 03h / 0Bh + column address | Clock out the data, then the spare area |
| Get / set features | 0Fh / 1Fh | Configuration (including the ECC enable bit), protection and status registers |

Most SPI NAND has **on-die ECC enabled by default**, so data reads come back already corrected and the spare area's ECC bytes may be hidden or partly reserved. Tools such as **SNANDer** and some flashrom forks read SPI NAND; universal programmers support many parts.

## From raw dump to usable image

1. **Identify the geometry** from the datasheet or the ONFI parameter page: page size, spare size, pages per block.
2. **Check the dump size** against data-only and data-plus-spare sizes.
3. **List bad blocks** from the markers (and any BBT).
4. **Apply ECC** if you know the scheme, or at least note which pages show bit errors between reads.
5. **Strip the spare area**:

```python
PAGE, OOB = 2048, 64
with open("raw.bin", "rb") as f, open("data.bin", "wb") as out:
    while chunk := f.read(PAGE + OOB):
        out.write(chunk[:PAGE])
```

6. **Find the partitions.** The boot log's MTD partition table (`Creating 6 MTD partitions on "nand0"` followed by offsets and names) or the kernel's `mtdparts=` boot argument tells you where each starts.
7. **Hand each partition to the right tool**: UBI images to `ubireader`, JFFS2 to `jefferson`, YAFFS2 to a YAFFS extractor (it needs the spare area, so keep a copy with OOB), bootloaders and kernels to binwalk. [Flash filesystems and layouts](lesson:memory-chips/flash-filesystems-and-layouts) covers each.

### When the layout isn't simple

Some SoC NAND controllers don't store data and spare bytes separately. The **syndrome** or **interleaved** layout puts ECC bytes after each 512-byte chunk inside the page (512 data, 16 ECC, 512 data, 16 ECC…). Stripping the last 64 bytes of each page then leaves ECC in the middle of your data. The tell-tale sign is a filesystem that's almost right, with corruption at regular intervals. The controller's Linux driver source describes its layout precisely.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Running binwalk on a raw dump with spare bytes | Filesystems found but impossible to extract | Strip the spare area first |
| Stripping the spare area before checking bit errors | Uncorrectable compressed data | Apply ECC, or compare several reads |
| Expecting identical hashes from two NAND reads | Endless re-reading | Compare page by page; isolated bit flips are normal |
| Ignoring bad blocks | A kernel or partition shifted by a block | Remove bad blocks where the software skipped them |
| Stripping a syndrome layout as if it were separate | Regular corruption | Find the controller's layout |

## Going further

- **The ONFI specification** (Open NAND Flash Interface) defines commands, the parameter page and the standard pinout.
- **The Linux kernel's MTD documentation** and NAND controller drivers in `drivers/mtd/nand/raw/` describe ECC layouts.
- **mtd-utils** (`nanddump`, `ubinfo`) and **ubi_reader** for working with dumps.
- Glossary: [NAND flash](term:nand-flash), [chip-off](term:chip-off).

## Recap

- NAND reads and programs pages, erases blocks, and stores a spare (OOB) area after each page: raw dumps include it.
- Bits flip; ECC in the spare area (or on-die) corrects them, so NAND reads may differ slightly and ECC should be applied before stripping.
- Bad blocks come from the factory, marked by a non-FFh byte in the first page's spare area; software skips them, keeps a BBT, or (UBI) tolerates them.
- Parallel NAND uses an 8-bit bus with CLE, ALE and strobes; Read ID and the ONFI parameter page give its geometry. SPI NAND reads a page into cache, then out.
- To analyse a dump: get the geometry, list bad blocks, apply ECC, strip the spare area, find partitions, and extract each with the right tool.
