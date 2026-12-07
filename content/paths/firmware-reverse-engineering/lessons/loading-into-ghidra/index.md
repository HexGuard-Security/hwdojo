---
title: "Loading firmware into Ghidra"
summary: How to load a raw microcontroller image so the disassembler understands it, with the right processor, base address and memory map, and how to find the reset handler and main.
minutes: 17
status: draft
---
## A raw image has no labels

A Linux program carries a header that tells a disassembler everything: the processor, where each part loads, where execution starts. A microcontroller's flash dump has none of that. It's just the bytes the chip runs, starting at whatever address the chip maps its flash to. Load it carelessly and every address is wrong, every pointer misses, and the tool finds nothing.

This Lesson uses **Ghidra**, a free disassembler and decompiler released as open source by the US National Security Agency. The same ideas apply to any other disassembler.

## Three facts you need first

Before importing, find out:

1. **The processor.** For a Cortex-M chip, that's 32-bit Arm, little-endian, Thumb (Ghidra's language `ARM:LE:32:Cortex`).
2. **The base address**: where the image sits in the chip's memory map. The datasheet's memory map says where flash is mapped:

| Chip family | Flash starts at |
| --- | --- |
| RP2040 (code runs from external flash, XIP) | 0x10000000 |
| STM32 | 0x08000000 |
| nRF52, many others | 0x00000000 |

3. **Where the image came from.** A dump that starts at the very beginning of flash loads at the base address. A dump of part of flash (say, from 0x10001000) loads at that address instead.

If you don't know the base, the image can tell you. Absolute pointers inside it, in the vector table or in tables of string addresses, cluster around the real base. If most pointers start with 0x0800…, the image belongs at 0x08000000.

## Importing

In Ghidra:

1. **File → Import File**, choose the dump.
2. **Format:** Raw Binary.
3. **Language:** ARM, Cortex, little-endian, 32-bit (`ARM:LE:32:Cortex`).
4. **Options → Base Address:** the address from the datasheet, such as `0x10000000`.
5. Open the program, but **say no to automatic analysis for now**. On a raw image it does better once you've told it where the code starts.

It also helps to add the chip's other memory as empty blocks (**Window → Memory Map**): SRAM (0x20000000 on most Cortex-M chips) and the peripheral regions (0x40000000 and up). Then accesses to RAM and hardware registers show as addresses in known regions rather than errors. For many chips there are also scripts that load an **SVD file**, the vendor's description of every peripheral register, so writes to 0x40034000 read as `UART0.DR`.

## The vector table

Every Cortex-M image contains a **vector table**: a list of 32-bit addresses the processor reads at reset and on every interrupt. Its first two entries are the ones that matter:

| Offset | Holds |
| --- | --- |
| 0x00 | The initial stack pointer (an address in SRAM, such as 0x20040000) |
| 0x04 | The **reset handler**: where the code starts (an odd address: Thumb) |
| 0x08 onwards | Handlers for faults and interrupts |

The rest of the table follows a fixed layout on every Cortex-M chip, then continues with the chip's own interrupts:

| Offset | Entry | Offset | Entry |
| --- | --- | --- | --- |
| 0x08 | NMI | 0x2C | SVCall (system calls, RTOS) |
| 0x0C | HardFault | 0x30 | Debug monitor |
| 0x10 | MemManage (M3 and up) | 0x38 | PendSV (RTOS context switch) |
| 0x14 | BusFault (M3 and up) | 0x3C | SysTick (timer tick) |
| 0x18 | UsageFault (M3 and up) | 0x40 onwards | IRQ0, IRQ1, … (the chip's peripherals) |

Many entries point to the same tiny "default handler" (an infinite loop). The ones that point elsewhere are interrupts the firmware actually uses: a UART interrupt handler, for example, is where received bytes first arrive, and a good place to start following input. The chip's reference manual lists which peripheral each IRQ number belongs to.

On most chips the table is at the start of flash. The RP2040 is different: its first 256 bytes are **boot2**, a small loader the boot ROM runs to set up the flash chip, and the firmware's vector table follows at 0x10000100.

::figure[An RP2040 flash image in the disassembler: boot2 first, then the vector table, whose second entry points to the reset handler.]{src="./vectors.svg" alt="A column of memory from 0x10000000. 0x10000000 to 0x100000FF is boot2. At 0x10000100 the vector table begins: the first word is the initial stack pointer 0x20040000, the second is the reset handler 0x100001F5. An arrow goes from that entry down to the code at 0x100001F4, labelled reset_handler, which calls main."}

To start: go to the table, define its first entries as 32-bit pointers (`dword`, then **Data → pointer**), follow the reset handler's address (clearing the odd bit), and press **F** there to make it a function. Name it `reset_handler`. Then run **Analysis → Auto Analyze**: Ghidra follows the calls from there and finds most of the code on its own.

## Finding your way around Ghidra

| Window | Use |
| --- | --- |
| Listing | The disassembly, with addresses, bytes, labels and comments |
| Decompiler | C-like code for the current function, updated as you rename and retype |
| Symbol Tree | Every function and label; filter by name |
| Defined Strings (Window → Defined Strings) | All strings found, with addresses; double-click to jump |
| Memory Map | The address regions: add SRAM and peripherals here |
| Function Graph | The current function as a flowchart of blocks: good for checks and loops |

The keys you'll use most (in the Listing; most also work in the Decompiler):

| Key | Action |
| --- | --- |
| G | Go to an address or label |
| L | Rename (label, function or variable) |
| ; | Add a comment |
| F | Create a function at the cursor |
| D | Disassemble here (mark as code) |
| C | Clear code or data back to raw bytes |
| B | Define data, cycling byte, word, dword, qword |
| T | Choose a data type (pointer, string, structure…) |
| Ctrl+L | Retype a variable (in the Decompiler) |
| Ctrl+Shift+F, or right-click → References | Show references to the address under the cursor |
| Alt+← | Go back |

## Analysis options worth changing

When you run Auto Analyze on a raw Cortex-M image:

- Turn on **ARM Aggressive Instruction Finder** if large stretches of code aren't found; check its results, as it can mistake data for code.
- Keep **Function ID** on: it recognises common library functions (from Ghidra's signature databases) and names them, saving you from reading `memcpy` by hand.
- **Non-Returning Functions**: mark functions such as an infinite error loop as non-returning (right-click → Edit Function), so code after calls to them isn't misread.
- After analysis, look at **Defined Strings**: the number of strings with references (XREFs) is a quick health check. If none have references, the base address is wrong.

## From reset to main

The reset handler is short and nearly always does the same three things, the C runtime's start-up:

1. **Copy initialised data** from flash into SRAM: a loop reading from a flash address and storing to 0x2000….
2. **Zero the uninitialised data** (`.bss`): a loop storing 0 to a range of SRAM.
3. **Call main**, then loop forever if it ever returns.

The function it calls last is `main`. Name it. Everything interesting starts there: hardware set-up, then the device's main loop.

## A worked example

The DoorLock image from the Labs, `fw.bin`, 8 KB from an RP2040:

1. Import as Raw Binary, `ARM:LE:32:Cortex`, base `0x10000000`. Add an SRAM block at `0x20000000` (256 KB) and a peripheral block at `0x40000000`.
2. Go to `0x10000100` (after boot2). Define two dwords: `0x20040000` (stack, at the top of SRAM) and `0x100001f5` (reset handler, odd).
3. Go to `0x100001f4`, press F, rename it `reset_handler`. Run Auto Analyze.
4. `reset_handler` has a loop storing zeros to 0x2000… (`.bss`), then a call: rename the target `main`.
5. In Defined Strings, `PIN: ` and `Wrong PIN.` now show references into one function: the PIN check, which [Finding the check](lesson:firmware-reverse-engineering/finding-a-check) picks up.

## Other disassemblers

| Tool | Notes |
| --- | --- |
| Ghidra | Free, open source, strong decompiler, scriptable in Java and Python |
| IDA Free / IDA Pro | The long-time industry standard; the free version supports common architectures with a cloud decompiler |
| Binary Ninja | Commercial, with a modern interface and intermediate languages |
| radare2 / rizin with Cutter | Free and open source, command-line first with a GUI |
| `arm-none-eabi-objdump -D -b binary -marm -Mforce-thumb` | Quick disassembly of a raw image from the command line |

The steps in this Lesson (processor, base address, vector table, reset to `main`) are the same in all of them.

## When the code looks like nonsense

- **Every instruction is weird and branches go nowhere:** the base address is wrong, or the language is wrong. Check the vector table's pointers line up with real code.
- **Strings show but nothing refers to them:** the base is off, so pointers to the strings don't match their addresses.
- **Islands of garbage between functions:** literal pools and tables decoded as instructions. Clear them (**Clear Code Bytes**) and mark them as data.

## Going further

- Write a short Ghidra script that defines the vector table and creates functions at every handler address: you'll reuse it for every Cortex-M image.
- Ghidra's headless analyzer (`analyzeHeadless`) runs import and analysis from the command line, handy for comparing many images.

## Recap

- A raw dump needs the processor (`ARM:LE:32:Cortex` for Cortex-M) and the base address from the datasheet's memory map.
- The vector table's second word is the reset handler. On an RP2040 it follows 256 bytes of boot2.
- Make the reset handler a function, let analysis run, and follow it to `main`.
- Nonsense code usually means a wrong base address or data decoded as code.
- Interrupt handlers in the vector table (from offset 0x40) are where peripheral input first arrives.
- Learn the Listing, Decompiler and Defined Strings windows and a dozen keys; strings with references are the quickest health check.
