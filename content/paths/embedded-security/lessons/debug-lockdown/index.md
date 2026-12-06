---
title: Locking the debug port
summary: Readout protection, debug fuses and authenticated debug, what each blocks, and the gaps that keep debug access worth trying.
minutes: 9
status: draft
---
## Why debug matters so much

A working [SWD](term:swd) or [JTAG](term:jtag) port gives you everything: halt the core, read and write memory, dump flash, set breakpoints on the check you care about. It beats every software defence, because it sits underneath the software. That's why the first hardening step on almost any product is to close it.

## The ways a port gets closed

**Disabled in software.** The firmware reconfigures the debug pins as ordinary GPIO early in boot. Weak: the port works until that code runs, so connecting under reset (holding the reset line while the probe attaches) often catches the core before the pins are reassigned.

**Readout protection (RDP).** Many microcontrollers have protection levels kept in option bytes or fuses. A common pattern:

| Level | Debug | Flash readable over debug |
| --- | --- | --- |
| 0 | Yes | Yes |
| 1 | Yes, limited | No; turning it off erases flash |
| 2 | No | No; permanent |

At level 1 the probe connects, but any read of flash returns errors or zeroes, and lowering the level wipes the flash first, so you get a blank chip, not its contents.

**Debug fuses.** The chip permanently disconnects its debug access port when a fuse is blown. Nothing on the pins answers.

**Authenticated debug.** The port stays, but it opens only after the probe answers a cryptographic challenge with a key the manufacturer holds. Service centres can still debug; you can't, without the key.

## Where lockdown breaks

- **Never enabled.** As with secure boot, check first. A probe that connects and reads the chip's ID is the start; try reading flash.
- **Software-only disable.** Connect under reset, or find a moment (a bootloader, a low-power mode) where the pins are still debug pins.
- **Protection levels with known bypasses.** Some chip families have published attacks on level 1: reading flash through the debug port's side effects, or glitching the option-byte load at power-up so the chip boots as if unprotected. Search for the exact part number before assuming it's safe.
- **RAM is still open.** Level 1 on some parts blocks flash but not RAM or peripherals. Keys and decrypted data copied into RAM may be readable.
- **The rest of the board.** An external [SPI flash](term:spi-flash) or [eMMC](term:emmc) beside the processor isn't covered by the processor's readout protection. Read it with a clip or [chip-off](term:chip-off).
- **Other ports.** A UART bootloader in ROM, a USB update mode, a factory test command: any path that reads or writes memory is a debug port by another name.

## Mass erase: the defender's last line

When protection is lowered, a well-designed part **erases everything first**. That's what makes level 1 meaningful: you can get the chip back, but not its secrets. When reviewing a design, check that every unlock path erases, including the factory ones.

## Recap

- Debug access beats software defences, so closing it comes first.
- Ports are closed by software, readout protection levels, fuses, or authenticated debug.
- Look for lockdown that was never enabled, software-only disables, published bypasses for the exact part, open RAM, external memory, and other update or test paths.
