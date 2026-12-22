---
title: "Where does byte zero go?"
summary: "A linker map, a flat binary and one calibration value explain why a file offset and a memory address can both be right."
status: draft
cover: ./cover.svg
coverAlt: A firmware image drawn as a strip, with arrows from pointers in the code to strings in the image, lining up only when the image is shifted to the right base address
related:
  - lesson:firmware-reverse-engineering/loading-into-ghidra
  - lesson:advanced-firmware-reverse-engineering/peripherals-and-memory-maps
  - term:vector-table
  - term:literal-pool
  - term:svd-file
---
The release engineer says the display brightness lives at `0x20000004`. The factory team says it ships at `0x08005204`. The person comparing two builds has the strongest evidence of all. The brightness changed at byte `0x1204` in a file that is barely five kilobytes long.

All three are looking at the same four bytes.

Imagine a small desk clock we build ourselves. The factory loads the clock's application into flash. At startup, the application copies a handful of settings into RAM so it can change them while the clock runs. We have the build's linker map and its flat binary. That's enough to account for every number above.

## The map that came with the build

Here is a simplified linker map for this fictional clock. Each row describes a section, a group of bytes the linker places together. Sizes and addresses are hexadecimal.

| Section | Size | Load address | Run address |
| --- | --- | --- | --- |
| `.text` | `0x1200` | `0x08004000` | `0x08004000` |
| `.data` | `0x0040` | `0x08005200` | `0x20000000` |

The clock runs its code directly from flash, so the two addresses for `.text` agree. The initial values for `.data` also ship in flash. A startup routine copies them into RAM before the clock starts displaying the time.

The linker's **load memory address** (LMA) tells us where a section's initial bytes are stored in this build. Its **virtual memory address** (VMA) tells us where the program expects that section at run time. The [GNU linker manual](https://sourceware.org/binutils/docs/ld/Basic-Script-Concepts.html) explains the two names. The word “virtual” can appear in a map even on a tiny controller with no virtual memory hardware.

## Follow the brightness value

Brightness starts four bytes into `.data`. Pick the column that answers the question in front of you.

- **Where is the factory default in flash?** Add four to the load address of `.data`. That gives `0x08005204`.
- **Where does the running clock keep brightness?** Add four to the run address instead. That gives `0x20000004`.
- **Where is the default in the factory file?** The file begins with `.text`. Skip its `0x1200` bytes, then four more. The offset is `0x1204`, or 4,612 bytes from the start.

That last answer depends on how the factory file was made. In this example GNU objcopy wrote a raw binary containing just those two contiguous sections. [Its binary output](https://sourceware.org/binutils/docs/binutils/objcopy.html) begins at the lowest load address among the sections copied. Our build record therefore says **file byte zero corresponds to `0x08004000`**. The file itself carries no label saying so.

As a cross-check, the two sizes add up to `0x1240`, or 4,672 bytes. A four-byte value starting at byte 4,612 fits entirely within that file.

## What changes when packaging changes?

Now the factory adds a 64-byte product header before the very same payload. The new file is 4,736 bytes. Where would you expect the initial brightness?

The payload starts at offset `0x40`, so the answer is `0x1244`. Neither address in the linker map has moved. The installer consumes the header separately and stores the same payload at the same flash address.

A difference of exactly 64 bytes between two reports can be a clue about the packaging. The product's format description is what settles it. Compression, omitted sections or multiple payloads would need a different explanation.

## What to ship with the binary

For our clock, one short note would have saved three people a meeting.

> Clock display build 17. The factory file has a 64-byte header. The application payload begins at file offset 0x40 and loads at 0x08004000. The linked data section is copied to RAM at startup. Keep the build 17 linker map with this package.

Next time an address appears in a bug report, ask which file, which build and which moment in the clock's life it describes. The answers usually matter more than the number of digits in the address.
