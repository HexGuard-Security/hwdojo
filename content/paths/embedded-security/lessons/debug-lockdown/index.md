---
title: Locking the debug port
summary: Readout protection, debug fuses and authenticated debug, what each blocks, and the gaps that keep debug access worth trying.
minutes: 15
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

## Protection by chip family

The names differ; the ideas repeat:

| Family | Mechanism | Locked state | Unlocking |
| --- | --- | --- | --- |
| STM32 | RDP levels 0, 1, 2 in option bytes | Level 1: debug works, flash reads refused. Level 2: debug off for good | Level 1 → 0 mass-erases flash; level 2 can't be undone |
| Nordic nRF52, nRF53 | APPROTECT (hardware-enforced in newer revisions, plus a firmware-controlled part) | The debug port answers; the memory access port refuses | `recover` erases the chip and reopens it |
| NXP LPC | Code Read Protection (CRP1, CRP2, CRP3) word in flash | Increasing restrictions on debug and the ROM bootloader | CRP3 is permanent |
| Microchip SAM | Security bit | Debug access to memory blocked | Chip erase clears it |
| ESP32 | eFuses disabling JTAG; secure boot and flash encryption | JTAG pins don't respond; flash contents encrypted | Permanent |
| RP2350 | OTP settings for debug, secure boot | Debug disabled or restricted | Depends on settings; RP2040 has none |
| Application processors | JTAG fuses, secure lifecycle states, authenticated debug | No TAP, or a TAP that needs a signed token | Only with the vendor's key |

### Lifecycle states

Many modern chips formalise this as **lifecycle states**: a development state with everything open, a production state with debug closed or authenticated, and a return-merchandise (RMA) state for failure analysis that's only reachable after erasing secrets. Reviewing a design means checking which state shipped units are in and how each transition is protected.

## Assessing a port

You don't need to defeat a protection to report on it. The assessment is mostly observation:

| Step | Tells you |
| --- | --- |
| Find the pads and connect a probe (see [Debug ports: JTAG and SWD](lesson:wired-interfaces/jtag-and-swd)) | Whether the port is wired out at all |
| Read the debug port's IDCODE | Whether the port is alive |
| Try to read memory through the memory access port | Whether access is open, refused (locked) or partially open |
| Read the protection status the vendor exposes (option bytes, a status register, the vendor tool's info command) | The exact level or state configured |
| Try connecting under reset | Whether the protection is only applied by firmware after boot |
| Try reading RAM and peripherals as well as flash | Whether the lock covers everything or only flash |
| List other paths to memory: ROM bootloaders, USB or UART update modes, factory commands | Whether there's a second door beside the locked one |

Use only read-only commands while assessing: unlocking commands on locked parts usually **erase the chip**, which destroys the evidence and the device's firmware.

## Where lockdown breaks

- **Never enabled.** As with secure boot, check first. A probe that connects and reads the chip's ID is the start; try reading flash.
- **Software-only disable.** Connect under reset, or find a moment (a bootloader, a low-power mode) where the pins are still debug pins.
- **Protection levels with known bypasses.** Some chip families have published attacks on level 1: reading flash through the debug port's side effects, or glitching the option-byte load at power-up so the chip boots as if unprotected. Search for the exact part number before assuming it's safe.
- **RAM is still open.** Level 1 on some parts blocks flash but not RAM or peripherals. Keys and decrypted data copied into RAM may be readable.
- **The rest of the board.** An external [SPI flash](term:spi-flash) or [eMMC](term:emmc) beside the processor isn't covered by the processor's readout protection. Read it with a clip or [chip-off](term:chip-off).
- **Other ports.** A UART bootloader in ROM, a USB update mode, a factory test command: any path that reads or writes memory is a debug port by another name.

## Mass erase: the defender's last line

When protection is lowered, a well-designed part **erases everything first**. That's what makes level 1 meaningful: you can get the chip back, but not its secrets. When reviewing a design, check that every unlock path erases, including the factory ones.

## A worked example

A smart lock with an nRF52 has five pads near the chip:

1. The probe connects and reads the debug port IDCODE `0x2BA01477`: the port is alive.
2. Reading flash at `0x00000000` fails with an access error, and so does RAM: the memory access port is refusing all access. That's APPROTECT, enabled.
3. The vendor's tool reports the device as protected, and offers only a recovery that erases it. No unlock is attempted.
4. The lock also accepts firmware updates over BLE: that path, not the debug port, is the one to examine next.

The finding is positive (debug is locked as designed), and the assessment moves to the remaining paths.

## What good looks like

- Debug **locked in hardware** (fuses or a hardware-enforced protection level), not only disabled by firmware.
- **Every unlock path erases** secrets first, including factory and RMA paths.
- RAM and peripherals covered, not just flash; external memory **encrypted** with a key the locked chip holds.
- **Authenticated debug** where service access is genuinely needed, with per-device or well-protected keys.
- Pads removed or not populated on production boards: not a protection on its own, but one less invitation.

## Going further

- Read the debug and protection chapter of one chip family's reference manual end to end; the state diagrams make every later chip easier.
- Read published research on readout-protection weaknesses in older microcontroller families to see why vendors moved to hardware-enforced protection.

## Recap

- Debug access beats software defences, so closing it comes first.
- Ports are closed by software, readout protection levels, fuses, or authenticated debug.
- Look for lockdown that was never enabled, software-only disables, published bypasses for the exact part, open RAM, external memory, and other update or test paths.
- Assess by observation: IDCODE, memory access, the vendor's status readout, connecting under reset, and the other paths to memory. Never run unlock commands on evidence.
- Good designs lock in hardware, erase on every unlock path, and cover RAM and external memory.
