---
title: Finding a firmware image's load address
summary: A raw image loaded at the wrong address is unreadable. Three ways to find the right one, from the vector table to matching string pointers, worked through on one image.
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
A raw firmware image is just bytes: it doesn't say where in memory it expects to run. Load it at the wrong address and every pointer points to the wrong place. Strings aren't referenced, calls land mid-function, and Ghidra's analysis produces nonsense. The right **load address** (or base address) fixes all of that at once.

Here's one image, `app.bin`, 96 KB, from a Cortex-M device, and three ways to find its base.

## Method 1: the vector table

A Cortex-M image that starts at the beginning of flash begins with its [vector table](term:vector-table): the initial stack pointer, then the reset handler's address, then the other handlers.

```
$ xxd -l 16 app.bin
00000000: 0050 0020 c540 0108 2d41 0108 2d41 0108
```

Read as little-endian 32-bit words: `0x20005000` (stack pointer, in RAM, plausible), then `0x080140C5`, `0x0801412D`, `0x0801412D`. The handlers all sit just above `0x08014000`, with the low bit set for Thumb. On this chip family flash starts at `0x08000000`, so if the image were at the start of flash the handlers would be near `0x08000000`. They're 80 KB in.

That tells us something useful: `app.bin` isn't at the start of flash. It's an application loaded after a bootloader, at **`0x08014000`**, with its handlers a little way in. Check: the reset handler at `0x080140C5` is offset `0xC4` in the file, which should be the start of a function, and is (`push {r4, lr}` in the disassembly).

## Method 2: string pointers

When there's no vector table, or to confirm one, use the pointers to strings. Code refers to a string by its absolute address, stored in a [literal pool](term:literal-pool) near the code. So:

1. List the offsets of strings in the file (`strings -t x app.bin`): say `"config: bad crc"` is at offset `0x12A40`.
2. List the 32-bit values in the image that look like flash pointers (`0x08xxxxxx`).
3. For a candidate base *B*, count how many pointers equal *B* + a string's offset.

The right base makes many pointers land exactly on the start of strings; every wrong one makes almost none. Here, `0x08014000 + 0x12A40 = 0x08026A40`, and that value appears in a literal pool next to a call to the logging function. Tools such as **rbasefind** automate the search over every candidate base and print the best scores.

## Method 3: the chip and the bootloader

If you have the whole flash dump rather than just the app, the bootloader itself usually reveals the address it jumps to: look for a load of the application's vector table address followed by setting the stack pointer and branching. Device documentation, linker scripts in a vendor's SDK and update file headers often give the address directly too.

## Confirming it

Load `app.bin` into Ghidra at `0x08014000` (using the [chip's memory map](lesson:advanced-firmware-reverse-engineering/peripherals-and-memory-maps) for RAM and peripherals), and check:

- Strings now show cross-references from code.
- Function calls land on function starts.
- The reset handler copies data to RAM and calls `main`.

If two of these hold, you've got it. If none do, the image may be compressed or encrypted rather than misplaced: check its [entropy](term:entropy) before trying more bases.
