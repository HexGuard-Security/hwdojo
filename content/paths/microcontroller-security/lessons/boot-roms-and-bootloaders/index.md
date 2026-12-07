---
title: Boot ROMs and bootloaders
summary: How each common microcontroller family decides what to run at reset, the ROM bootloaders behind STM32's BOOT0 pin, ESP32's download mode and RP2040's BOOTSEL, what each can read and write, second-stage bootloaders such as MCUboot, and what to check about them in an assessment.
minutes: 20
status: draft
---
## What runs first

When a microcontroller comes out of reset, it doesn't start your firmware directly. A small program in **mask ROM**, fixed at manufacture, runs first. It reads **strapping pins** and configuration bits, then either jumps to the firmware or starts a built-in **bootloader** that talks over UART, USB or another interface so the factory can program the chip.

Those ROM bootloaders can't be removed, so they're part of every product's attack surface. The questions are how to enter one, what it allows, and what protections restrict it.

::figure[How five common families enter their built-in loader, what it offers, and what blocks it from reading the firmware.]{src="./boot-entry.svg" alt="A table of five families. STM32: enter with BOOT0 high at reset; a system-memory bootloader over UART (8E1, sync 0x7F), USB DFU, I2C, SPI or CAN; reads refused at RDP levels 1 and 2. ESP32: GPIO0 low at reset; UART or USB download mode driven by esptool; Secure Download Mode blocks reads and flash encryption hides contents. RP2040: QSPI chip select (BOOTSEL) low at reset; USB mass storage for UF2 files and PICOBOOT for picotool; nothing blocks it, and picotool can save the whole flash. nRF52: no ROM loader; a bootloader in flash (Secure DFU over BLE or serial) if fitted, accepting only signed images if it checks. AVR: RESET held low; ISP programming over SPI, and Arduino boards add a serial bootloader; lock bits block reads."}

## STM32: the system-memory bootloader

Every STM32 has a bootloader in a ROM region called **system memory**. Which memory the chip boots from depends on the **BOOT0** pin (and on newer parts, option bytes such as nBOOT0 and nBOOT1):

| BOOT0 | Boots from |
| --- | --- |
| Low (the usual production strap) | Main flash: the product's firmware |
| High | System memory: ST's bootloader |

The bootloader supports interfaces that vary by part (listed in ST's **AN2606**): USART on almost all, USB DFU on parts with USB, and I2C, SPI or CAN on some. Over USART it expects **8 data bits, even parity**, and a **0x7F** byte to synchronise its baud rate. Its command set includes:

| Command | Code | Notes |
| --- | --- | --- |
| Get / Get ID | 0x00 / 0x02 | Version, supported commands, product ID |
| Read Memory | 0x11 | **Refused when readout protection is active** |
| Write Memory | 0x31 |  |
| Erase | 0x43 or 0x44 |  |
| Go | 0x21 | Jump to an address |
| Readout Protect / Unprotect | 0x82 / 0x92 | Unprotect lowers RDP to level 0, **which mass-erases the flash** |

Tools: **stm32flash** (UART), **dfu-util** (USB DFU), **STM32CubeProgrammer** (all).

In a product, BOOT0 is usually tied low through a resistor. If it's a strap resistor with an exposed pad, the bootloader is one jumper away. That's expected and fine when readout protection is enabled. Without it, the whole flash can be read over a UART.

## ESP32: download mode

The ESP32 family's ROM reads **strapping pins** at reset; the important one is **GPIO0** (GPIO9 on the C3 and C6). Pulled low at reset, the chip enters **download mode** instead of booting from flash. The boot message on UART0 tells you which happened:

```text
rst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)        normal boot from flash
rst:0x1 (POWERON_RESET),boot:0x3 (DOWNLOAD_BOOT(UART0/UART1/SDIO_REI_REO_V2))
waiting for download                                            download mode
```

In download mode, **esptool** talks to the ROM:

| Command | Does |
| --- | --- |
| `esptool.py chip_id` / `flash_id` | Identify the chip and its flash |
| `esptool.py read_mac` | Factory MAC address |
| `esptool.py read_flash 0 0x400000 dump.bin` | Read 4 MB of flash |
| `esptool.py write_flash 0x10000 app.bin` | Write an image |
| `espefuse.py summary` | Show the eFuses: security settings, keys' read protection, chip revision |

Development boards wire DTR and RTS from their USB-serial chip to EN and GPIO0 through two transistors ([Diodes and transistors](lesson:electronics/diodes-and-transistors)), so esptool can enter download mode by itself. On a product, you hold GPIO0 to ground while resetting.

What download mode can reveal depends on eFuses: **Secure Download Mode** limits the ROM to a few commands and blocks reads, and **flash encryption** means anything read is ciphertext. [ESP32 in depth](lesson:microcontroller-security/esp32-in-depth) covers both.

## RP2040: BOOTSEL

The RP2040's ROM checks the QSPI chip-select line at reset. Held low (the **BOOTSEL** button on a Pico), the chip starts its **USB bootloader**, which offers:

- a **mass storage drive** (RPI-RP2) that accepts firmware as UF2 files;
- **PICOBOOT**, a USB interface used by **picotool**: `picotool info -a` describes the program in flash, and `picotool save -a dump.bin` reads the whole flash.

There's no readout protection on the RP2040: the code lives in a separate flash chip, so anyone with BOOTSEL access (or a clip on the flash chip) has it. The **RP2350** adds OTP-based secure boot, debug disabling and encrypted boot options.

## nRF52: no ROM loader

Nordic's nRF52 parts have no bootloader in ROM. Programming happens over SWD. Products that update in the field add a bootloader in flash, typically Nordic's **Secure DFU** (with a Master Boot Record and, on older SDKs, the SoftDevice BLE stack), which accepts only images signed with the product's ECDSA key. The protection that matters is **APPROTECT**, which blocks the debug port ([Readout protection](lesson:microcontroller-security/readout-protection)).

## AVR: ISP and serial bootloaders

8-bit AVR chips are programmed over **ISP**: an SPI interface active while RESET is held low, on a 6-pin header (MISO, VCC, SCK, MOSI, RESET, GND). **avrdude** with an ISP programmer reads flash, EEPROM and fuses, unless **lock bits** forbid it. Arduino-style products add a small serial bootloader (Optiboot) in the top of flash, which accepts uploads over UART after reset.

## Second-stage bootloaders

Above the ROM, many products run their own bootloader before the application:

| Bootloader | Found on | Security features |
| --- | --- | --- |
| **ESP-IDF second-stage bootloader** | ESP32 family | Checks app images; with secure boot, verifies signatures |
| **MCUboot** | Zephyr, many Cortex-M products | Signed images (RSA, ECDSA, Ed25519), swap-based A/B updates, rollback protection |
| **Nordic Secure DFU / nRF Connect SDK** | nRF52/53 | Signed updates over BLE or serial |
| **Vendor bootloaders** | Everything | Anything from strong signature checks to none at all |

[Secure boot](lesson:embedded-security/secure-boot) explains the chain of trust. For an assessment, the second stage is often where things go wrong: a bootloader that checks a CRC rather than a signature, accepts older vulnerable versions, or has a hidden "factory" command over UART.

## What to check

| Question | Why it matters |
| --- | --- |
| Can the ROM bootloader be entered (exposed BOOT0, GPIO0, BOOTSEL)? | It's the entry point to everything below |
| What does it allow, given the chip's protection settings? | Reads blocked by RDP, Secure Download Mode, lock bits, or not at all |
| Does the second-stage bootloader verify signatures, not just CRCs? | Otherwise modified firmware runs |
| Does it enforce rollback protection? | Otherwise old, vulnerable versions can be installed |
| Does it have extra commands on its UART? | Factory backdoors are common |

Bootloader access is normal and often unavoidable. The finding is when it combines with missing protection.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Talking to an STM32 bootloader at 8N1 | No answer | Use 8E1 and send 0x7F first |
| Running "Readout Unprotect" on a device to see what happens | The flash is mass-erased | Never send it to a device you need intact |
| Assuming an ESP32 dump is plaintext | Analysing ciphertext | Check flash encryption with `espefuse.py summary` |
| Forgetting the second-stage bootloader | Missing the most likely weakness | Identify and review it |

## Going further

- **ST AN2606** (bootloader modes by part) and **AN3155** (USART bootloader protocol).
- **Espressif's esptool and ESP-IDF boot documentation**.
- **Raspberry Pi's RP2040 datasheet**, section 2.8 (boot sequence), and **picotool**.
- **MCUboot documentation**.
- Glossary: [bootloader](term:bootloader), [DFU](term:dfu).

## Recap

- A mask-ROM program runs first, reads strapping pins, and either boots the firmware or starts a built-in bootloader.
- STM32: BOOT0 high gives the system-memory bootloader (UART at 8E1 after 0x7F, USB DFU and more); RDP blocks reads, and unprotect mass-erases.
- ESP32: GPIO0 low gives download mode for esptool; Secure Download Mode and flash encryption limit what it reveals.
- RP2040: BOOTSEL gives USB mass storage and PICOBOOT; picotool can read all of flash.
- nRF52 has no ROM loader; AVR uses ISP and lock bits.
- Second-stage bootloaders (MCUboot, vendor loaders) are often where signature and rollback checks are weak or missing.
