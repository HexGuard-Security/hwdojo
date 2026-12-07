---
title: Peripherals and memory maps
summary: Turn raw hardware addresses in firmware into named registers using datasheets and SVD files, and use them to find the code that drives UART, flash, radios and crypto.
minutes: 15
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

## A worked example: naming a UART from scratch

In an STM32F4 image with no symbols, a function writes to `0x40011004` in a loop that first tests bit 7 of `0x40011000`:

1. The reference manual's memory map puts **USART1** at `0x40011000`.
2. Its register map: offset `0x00` is **SR** (status), offset `0x04` is **DR** (data). Bit 7 of SR is **TXE**, "transmit data register empty".
3. So the loop is "wait until the transmitter is ready, then write a byte": rename the function `usart1_putc`.
4. Callers of `usart1_putc` that walk a string are `puts`; callers of those print messages, whose strings now explain whole areas of the code.

With an SVD loaded, steps 1 and 2 happen automatically, and the listing shows `USART1.SR` and `USART1.DR`.

## Peripheral addresses on common chips

| Chip | UART0/1 | GPIO | Flash controller | Notes |
| --- | --- | --- | --- | --- |
| STM32F4 | USART1 `0x40011000`, USART2 `0x40004400` | GPIOA `0x40020000` | FLASH `0x40023C00` | SVDs from ST, in CMSIS packs |
| nRF52840 | UARTE0 `0x40002000` | P0 `0x50000000` | NVMC `0x4001E000` | SVD in Nordic's MDK |
| RP2040 | UART0 `0x40034000`, UART1 `0x40038000` | SIO `0xD0000000`, IO_BANK0 `0x40014000` | (external QSPI flash via XIP at `0x10000000`) | SVD in the Pico SDK |
| ESP32 (Xtensa) | UART0 `0x3FF40000` | GPIO `0x3FF44000` | (external flash via cache) | Register descriptions in Espressif's TRM; SVDs for some parts |

Keep a cheat sheet for the chips you meet often; recognising `0x40011000` on sight saves a lookup every time.

## Interrupts and DMA

Peripherals often work through **interrupts** (the handler in the vector table runs when data arrives) and **DMA** (a controller copies data between a peripheral and memory without the CPU). For reverse engineering, that means:

- Received data may first appear in an **interrupt handler**, which puts it in a ring buffer that the main code reads later.
- With DMA, there may be no code that reads the peripheral's data register at all: look for writes to the DMA controller's registers that name the peripheral's data register as source and a RAM buffer as destination. That buffer is where input lands.

## Recap

- Cortex-M peripherals are controlled through registers at fixed memory addresses.
- The reference manual's memory map gives each peripheral's base address and registers.
- SVD files describe every register; load them into Ghidra to name them automatically.
- Use peripheral access to find logging, flash writes, crypto, radio parsing and protection settings.
- Datasheet and SVD turn addresses into named registers; keep a cheat sheet for familiar chips.
- Input may arrive through interrupt handlers or DMA into RAM buffers, not direct register reads.
