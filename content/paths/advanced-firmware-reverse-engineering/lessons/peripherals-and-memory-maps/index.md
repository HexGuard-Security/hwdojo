---
title: Peripherals and memory maps
summary: Turn raw hardware addresses in firmware into named registers using datasheets and SVD files, and use them to find the code that drives UART, flash, radios and crypto.
minutes: 10
status: draft
---
## Addresses that aren't memory

Load a microcontroller image into Ghidra and you'll see code reading and writing addresses like `0x40011004` that aren't in flash or RAM. They're **memory-mapped peripherals**: on ARM Cortex-M chips, every peripheral (UART, SPI, timers, GPIO, the radio, the crypto engine) is controlled by reading and writing registers at fixed addresses.

```
ldr  r3, =0x40011000      ; USART1 base
ldr  r2, [r3, #0]         ; status register
lsls r2, r2, #24          ; test TXE bit
bpl  wait
strb r0, [r3, #4]         ; write data register
```

Once you know `0x40011004` is "USART1 data register", that loop is obviously "send a byte on the serial port", and every function that calls it is printing something.

## The memory map

A chip's **reference manual** (not just the datasheet) has a **memory map**: which address ranges are flash, RAM and peripherals, and for each peripheral its base address and register layout. On Cortex-M the layout is broadly fixed by ARM:

| Range | Usually |
| --- | --- |
| `0x0000_0000`–`0x1FFF_FFFF` | Code: flash (sometimes aliased), boot ROM |
| `0x2000_0000`–`0x3FFF_FFFF` | SRAM |
| `0x4000_0000`–`0x5FFF_FFFF` | Peripherals |
| `0xE000_0000`–`0xE00F_FFFF` | ARM core peripherals: SysTick, NVIC, SCB |

The vendor decides the details inside each range.

## SVD files

Vendors publish **SVD files** (System View Description): XML describing every peripheral, register and bit field of a chip. Ghidra scripts and plugins (such as SVD-Loader) read an SVD and create named memory blocks and labels for every register. After that, the listing shows `USART1.DR` instead of `0x40011004`.

If you don't know the exact chip, try the SVD for the family: peripheral layouts are usually shared, and the matches (or mismatches) confirm your guess.

## Using peripherals to navigate

Peripherals are signposts. Find the code that touches:

- **The UART**, to find the logging function, then follow its callers' strings.
- **The flash controller**, to find code that writes settings or installs updates.
- **The crypto engine or TRNG**, to find key handling and where keys come from.
- **The radio**, to find packet parsing, the most exposed code on a wireless device.
- **Option bytes or fuses**, to find how readout protection and debug lock are set.

## Recap

- Cortex-M peripherals are controlled through registers at fixed memory addresses.
- The reference manual's memory map gives each peripheral's base address and registers.
- SVD files describe every register; load them into Ghidra to name them automatically.
- Use peripheral access to find logging, flash writes, crypto, radio parsing and protection settings.
