---
title: The microcontroller families
summary: Identify the microcontroller families you'll meet in IoT products from their markings and surroundings, and know for each its core, memory, debug port, boot ROM loader and the protections it offers, plus the clones and second-source parts that complicate the picture.
minutes: 20
status: draft
---
## A short list covers most devices

There are thousands of microcontroller part numbers, but a few families cover most consumer and industrial IoT products. Knowing them gives you, before you touch a probe, a good guess at where the firmware lives, which debug interface to look for, how the chip can be told to enter a bootloader, and which protections the designers had available.

## The families

| Family | Maker | Core | Flash | Debug | Typical products |
| --- | --- | --- | --- | --- | --- |
| **ESP32, ESP32-S2/S3, C3/C6/H2** | Espressif | Xtensa LX6/LX7 or RISC-V | External SPI flash (often inside the module) | JTAG (USB-JTAG on newer parts), UART download mode | Wi-Fi and BLE gadgets, smart plugs, bulbs, cameras |
| **ESP8266** | Espressif | Xtensa L106 | External SPI flash | UART download mode | Older Wi-Fi gadgets |
| **STM32** (F0–F7, G0/G4, L0–L5, H5/H7, U5, WB/WL) | ST | Arm Cortex-M0+ to M33/M7 | Internal, 16 KB – 2 MB | SWD, JTAG; system-memory bootloader | Industrial, appliances, drones, wallets |
| **nRF51, nRF52, nRF53, nRF54** | Nordic | Cortex-M0, M4, M33 | Internal, 256 KB – 1.5 MB | SWD | BLE wearables, trackers, locks, sensors |
| **RP2040, RP2350** | Raspberry Pi | Dual Cortex-M0+ (RP2040); dual M33 or RISC-V (RP2350) | External QSPI flash | SWD; USB BOOTSEL ROM | Hobby and small commercial products |
| **AVR** (ATmega, ATtiny) | Microchip | 8-bit AVR | Internal, 1–256 KB | ISP (SPI), debugWIRE, UPDI on newer parts | Simple controllers, Arduino-based products |
| **PIC** | Microchip | 8-, 16- and 32-bit | Internal | ICSP | Appliances, legacy industrial |
| **EFR32** (Series 1 and 2) | Silicon Labs | Cortex-M4/M33 | Internal | SWD | Zigbee, Thread and BLE products |
| **CC13xx, CC26xx** | Texas Instruments | Cortex-M3/M4/M33 | Internal | JTAG, cJTAG | Zigbee, Thread, sub-GHz sensors |
| **LPC, Kinetis, i.MX RT** | NXP | Cortex-M | Internal or external | SWD, JTAG | Industrial, payment terminals, audio |
| **GD32, CH32, AT32, APM32** | GigaDevice, WCH, Artery, Geehy | Cortex-M or RISC-V | Internal | SWD (or vendor single-wire) | Low-cost designs, often pin-compatible with STM32 |
| **BK72xx, RTL87xx, W600/W800** | Beken, Realtek, Winner Micro | ARM or custom | External or stacked flash | UART loaders | Budget Wi-Fi bulbs and plugs |

::figure[Where the firmware lives decides what protects it: readout protection inside the chip, or flash encryption when the code sits in a separate flash chip.]{src="./where-firmware-lives.svg" alt="Two diagrams. Left, internal flash: a microcontroller with flash inside the chip, read over SWD or JTAG, protected by readout protection and debug locks in the chip itself (STM32, nRF52, AVR, EFR32). Right, external flash: an MCU or SoC wired to a separate 8-pin SPI flash chip; anyone with a clip can read the chip, and only flash encryption keeps its contents secret (ESP32, RP2040, most SoCs)."}

## Recognising them on a board

| Clue | Suggests |
| --- | --- |
| A metal-can module with an antenna trace and "ESP32-WROOM" or "ESP32-C3-MINI" | An ESP32 module: chip, flash and crystal inside the can |
| A square QFN marked with ST's logo and "STM32…", plus an 8 MHz crystal and a 32.768 kHz crystal | STM32 with an RTC |
| A small QFN or WLCSP marked "N52832" or "N52840", with a chip antenna or a meandered trace and a 32 MHz crystal | nRF52 |
| "RP2-B2" on a QFN-56 plus a separate 8-pin QSPI flash and a 12 MHz crystal | RP2040 |
| A five- or six-pad header labelled SWDIO, SWCLK, or 3V3, GND, DIO, CLK | An Arm part's SWD port |
| Pads labelled IO0 and EN, or a "BOOT" button | ESP32 or ESP8266 strapping for download mode |
| A six-pin 2×3 header next to an 8-bit chip | AVR ISP |

Read the full marking and look up the datasheet: the suffix encodes flash size and package ([How to read a datasheet](lesson:electronics/reading-a-datasheet)). For modules, the module's datasheet also gives the internal flash size and which pins are broken out.

## What each family offers for protection

| Family | Readout protection | Debug lock | Secure boot | Flash encryption |
| --- | --- | --- | --- | --- |
| ESP32 family | Not applicable (external flash): use flash encryption | JTAG disable eFuse | Yes (Secure Boot v1 or v2) | Yes (AES-XTS on newer parts) |
| STM32 | RDP levels 0, 1, 2; PCROP; write protection | RDP 2 disables debug permanently | On newer parts (TrustZone, secure boot and HDP on L5/U5/H5) | On some (OTFDEC on external flash) |
| nRF52/53 | APPROTECT (and SECUREAPPROTECT on nRF53) | Same | Via bootloader (signed DFU), and on nRF53 with TrustZone | No (internal flash) |
| RP2040 | None (code is in external flash) | None | No | No |
| RP2350 | Via OTP and secure boot | Debug can be disabled by OTP | Yes | Optional encrypted boot |
| AVR | Lock bits | Lock bits; disabling debugWIRE | No | No |
| EFR32 Series 2 | Debug lock, Secure Vault | Yes | Yes | On some (Secure Vault) |

That table is what's **possible**. The assessment question is what the product actually turned on, which the next Lessons show how to check.

## Clones and second sources

Low-cost products increasingly use **pin-compatible alternatives** to STM32 (GD32, CH32, AT32, APM32) or to familiar Wi-Fi chips. They matter to you because:

- Their **protection mechanisms differ** from the original, even when the register names match. A GD32 marked as a drop-in STM32 replacement doesn't necessarily implement RDP the same way.
- **Tools may misidentify them.** OpenOCD may need a different target configuration; the chip's ID registers (for example the DBGMCU IDCODE on STM32-compatible parts) tell you what it really is.
- **Counterfeit or remarked parts** exist ([Verifying hardware](lesson:physical-access-and-supply-chain/verifying-hardware)).

Always confirm the identity from the chip's own ID registers once you're connected, not just its marking.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Looking for internal flash on an ESP32 or RP2040 | Missing the external flash chip that holds everything | Check the family: external flash is normal here |
| Assuming a GD32 behaves exactly like an STM32 | Wrong conclusions about protection | Read its own datasheet and ID registers |
| Ignoring the module datasheet | Wrong flash size or missing pins | Read the module's datasheet as well as the chip's |
| Treating "has secure boot" as "uses secure boot" | Overrating the product | Check the device's configuration |

## Going further

- Each family's **datasheet** and **reference manual**; for ESP32, the **ESP-IDF security guides**.
- **ST AN2606** (STM32 system-memory boot mode) and **Nordic's nRF52 product specifications**.
- Glossary: [microcontroller](term:microcontroller), [SoC](term:soc), [readout protection](term:readout-protection).

## Recap

- ESP32, STM32, nRF52, RP2040, AVR, EFR32 and TI's CC parts cover most IoT products; budget Wi-Fi devices add Beken and Realtek.
- Modules, crystals, headers and strapping pads identify the family before you read the marking.
- ESP32 and RP2040 keep firmware in external flash; STM32, nRF52, AVR and EFR32 in internal flash.
- Each family offers different protections: readout protection, debug locks, secure boot and flash encryption.
- Clones and second sources may differ in protection and need their own tools; confirm identity from ID registers.
