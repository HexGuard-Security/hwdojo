---
title: Readout protection and debug locks
summary: How STM32 RDP levels, nRF52 APPROTECT, AVR lock bits and the RP2350's OTP locks protect firmware in internal flash, what each still leaves exposed, how to check a device's protection state without damaging it, and what published research says about relying on them.
minutes: 25
status: draft
---
## The lock on internal flash

When firmware lives inside the microcontroller, the chip itself decides who may read it. Every family has some form of **readout protection**: a setting, stored in non-volatile option bytes, fuses or OTP, that blocks the debug port and the bootloader from reading flash. For a product, it's the difference between "anyone with a $20 probe gets the firmware" and "getting the firmware needs a serious attack."

This Lesson covers the common mechanisms, how to check them on a device you're assessing, and what they do and don't protect.

## STM32: RDP levels

::figure[The three readout protection levels on classic STM32 families. Level 1 blocks flash reads but can be undone by erasing everything; level 2 disables debug permanently.]{src="./rdp-levels.svg" alt="Three states. Level 0, option byte AA: debug and bootloader read everything. Level 1, any other value: flash unreadable from debug, bootloader or code run from RAM; debug still connects. Level 2, option byte CC: debug disabled for good and option bytes locked. Arrows go from level 0 to level 1 and from level 1 to level 2; an arrow from level 1 back to level 0 mass-erases the flash; there's no way back from level 2 on classic families. A note says newer families (L5, U5, H5) add TrustZone states and password-based regression, but the principle is the same."}

| Level | Option byte | Debug port | Flash reads from debug, bootloader or RAM code | Going back |
| --- | --- | --- | --- | --- |
| **0** | `0xAA` | Full access | Allowed |  |
| **1** | Any value except AA and CC | Connects; can read RAM and peripherals, halt the core | **Blocked** (flash access disconnects as soon as a debugger is attached) | Setting level 0 **mass-erases** the flash |
| **2** | `0xCC` | **Disabled** | Blocked | Irreversible on classic families |

Related STM32 features:

| Feature | What it does |
| --- | --- |
| **WRP** (write protection) | Stops chosen sectors being erased or programmed, for example the bootloader |
| **PCROP** (proprietary code readout protection) | Makes chosen sectors execute-only: code runs but can't be read as data, even by other firmware on the chip |
| **TrustZone and product states** (L5, U5, H5) | Secure and non-secure worlds, with a lifecycle (open, provisioning, closed, locked) replacing simple RDP on newer parts |
| **HDP** (secure hide protection) | Hides boot code from later stages once it has run |

### Checking an STM32

| Method | What you see |
| --- | --- |
| Connect with a debug probe and try to read flash | At level 1, reads fail or return zeros while RAM reads work; at level 2, no connection at all |
| Read the option bytes with **STM32CubeProgrammer** (`-ob displ`) or **OpenOCD**'s `stm32f4x options_read 0` and similar | The RDP byte and WRP and PCROP settings |
| Talk to the system-memory bootloader | Read Memory is NACKed at level 1 |

**Never "unprotect" to check.** Setting RDP back to level 0 erases the flash, which destroys the evidence and the device's firmware.

### What level 1 leaves exposed

Level 1 is common in products because level 2 is irreversible (failed units can't be reprogrammed). But it leaves the debug port partly working: RAM, peripherals and CPU registers are still accessible, so secrets that live in RAM at runtime (keys loaded for use, decrypted data) may be readable by halting the core. Published research has also shown, on specific older families, ways to leak flash contents through level 1 using debug-interface behaviour, and to downgrade protection with fault injection. Treat level 1 as raising the bar, not closing the door.

## nRF52: APPROTECT

Nordic's nRF52 parts protect flash through the **access port protection** setting:

| Item | Details |
| --- | --- |
| Setting | `UICR.APPROTECT` (in the user information configuration registers) |
| Effect | The debugger's memory access port (AHB-AP) is blocked: no reads of flash, RAM or peripherals |
| Still available | The **CTRL-AP**, which can report the protection status and perform **ERASEALL** |
| Undoing it | ERASEALL (`nrfjprog --recover`) erases flash, RAM and UICR, then removes protection |

In 2020, voltage-glitching research showed that APPROTECT on then-current nRF52 revisions could be bypassed with physical access and fault-injection equipment. Nordic responded with hardware revisions in which the debug port is **locked by default** at every reset and the firmware must explicitly unlock it, so protection doesn't depend on a single value read at boot. When you assess an nRF52 product, record the chip's **revision** (the build code on the package) as well as its protection state.

### Checking an nRF52

| Method | Result if protected |
| --- | --- |
| `nrfjprog --readregs` or a debugger connection | Fails: access port protection is enabled |
| Read the CTRL-AP's APPROTECTSTATUS register (OpenOCD or pyOCD can) | Shows protection enabled |
| `nrfjprog --recover` | **Don't, during an assessment**: it erases the device |

## AVR: lock bits

AVR microcontrollers use **lock bits** programmed over ISP:

| Lock mode | Effect |
| --- | --- |
| 1 (LB = 11) | No protection |
| 2 (LB = 10) | Further programming of flash and EEPROM disabled |
| 3 (LB = 00) | Programming **and verification (reading)** disabled |

`avrdude -U lock:r:-:h` reads the lock byte. Lock bits clear only with a **chip erase**, which also erases flash and EEPROM. Older AVRs have been shown to leak data through invasive and fault-injection techniques, as with most 8-bit parts of their age.

## RP2040 and RP2350

The **RP2040** has no readout protection: its firmware is in an external flash chip, readable with a clip or through BOOTSEL. Products that need confidentiality on an RP2040 have to encrypt data themselves, with the key somewhere better than flash (which an RP2040 doesn't really have).

The **RP2350** adds **OTP** (one-time programmable) memory with settings to disable debug, enforce **signed boot**, and support encrypted boot, plus glitch detectors. Raspberry Pi ran a public hacking challenge on these protections, and several fault-injection and physical attacks were reported; the results are a good example of how protections get tested in the open.

## Other families

| Family | Mechanism | Check |
| --- | --- | --- |
| EFR32 (Series 2) | Debug lock, Secure Vault with secure boot and key storage | Simplicity Commander `security status` |
| ESP32 | eFuses: JTAG disable, flash encryption, secure boot, Secure Download Mode | `espefuse.py summary` ([ESP32 in depth](lesson:microcontroller-security/esp32-in-depth)) |
| TI CC26xx | CCFG settings to block debug | Read the CCFG area with a programmer |
| PIC | Code protection configuration bits | Read configuration words with a programmer |

## What readout protection doesn't cover

| Gap | Example |
| --- | --- |
| **Other interfaces** | A UART console or BLE command that dumps memory, or a firmware update that can be downgraded |
| **Runtime secrets in RAM** | Keys loaded into RAM, readable through a partly open debug port (STM32 level 1) |
| **External memories** | Settings in an unencrypted SPI flash or I2C EEPROM next to the protected MCU |
| **Firmware downloads** | The same firmware published as an update file |
| **Physical attacks** | Fault injection, side channels and decapsulation, covered in [Side channels and faults](lesson:embedded-security/side-channels-and-faults) |

That's why a protected microcontroller is the start of a good design, not the whole of it: secrets should be unique per device, kept in protected storage or a secure element, and never be the only thing stopping an attacker.

## An assessment checklist

| Check | Record |
| --- | --- |
| The chip's identity and revision | Marking, ID registers, build code |
| Protection state | RDP level and WRP/PCROP; APPROTECT; lock bits; eFuses or OTP |
| Debug port behaviour | What connects, what reads, what fails |
| Bootloader behaviour under that protection | Whether reads are blocked |
| Other routes to firmware and secrets | Update files, external memories, consoles |

Report a missing protection as a finding, and a present one as a positive observation with its limits.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Running "unprotect", ERASEALL or a chip erase to "check" | Firmware destroyed | Read the state; never regress it |
| Calling STM32 RDP level 1 "unreadable" | Overstating the protection | Note what level 1 still exposes |
| Ignoring the chip revision on nRF52 | Missing a known weakness | Record the build code |
| Focusing only on the MCU | Missing secrets in external memory | Check every memory on the board |

## Going further

- **ST AN4701 and the reference manual's "Flash memory protection" chapter** for your STM32 family.
- **Nordic's nRF52 product specification** (ACL, UICR and APPROTECT) and its 2020 security information notice.
- **Microchip's AVR datasheets**, memory programming chapters.
- **The Hardware Hacking Handbook** chapters on fault injection, for how protections are tested.
- Glossary: [readout protection](term:readout-protection), [eFuse](term:efuse), [fault injection](term:fault-injection).

## Recap

- STM32 RDP level 1 blocks flash reads but leaves debug partly open and can be undone only by mass erase; level 2 disables debug permanently. WRP, PCROP and TrustZone add finer control.
- nRF52 APPROTECT blocks the memory access port; ERASEALL removes it with everything else. Newer revisions lock debug by default after published glitching research.
- AVR lock bits mode 3 blocks reading; only a chip erase clears them.
- The RP2040 has no readout protection; the RP2350 adds OTP locks and signed boot.
- Check protection by reading its state, never by regressing it, and look for the gaps it doesn't cover: other interfaces, RAM, external memories and physical attacks.
