---
title: ESP32 in depth
summary: The ESP32 family you'll meet in countless IoT products, from the flash layout and partition table to the app image format and the NVS store where Wi-Fi passwords live, then flash encryption, secure boot, eFuses and Secure Download Mode, and how to check what a product enabled.
minutes: 25
status: draft
---
## The chip in everything

Espressif's ESP32 family (and the older ESP8266) is inside an enormous share of Wi-Fi and BLE products: plugs, bulbs, cameras, appliances, sensors, toys. Its firmware lives in an external SPI flash chip, usually inside a metal-can module, and it has good security features: flash encryption, secure boot, eFuses and a restricted download mode. Whether a product turned them on is one of the first questions in any assessment of an ESP32 device.

## The flash layout

::figure[A typical flash layout for an ESP32 with two OTA application slots. Offsets vary by product, so read the partition table at 0x8000.]{src="./esp32-flash.svg" alt="A memory map from 0x000000. Unused first 4 KB; 0x001000 second-stage bootloader; 0x008000 partition table; 0x009000 nvs, settings and Wi-Fi credentials; 0x00D000 otadata, which app slot boots; 0x00F000 phy_init, RF calibration; 0x010000 ota_0, application; 0x1F0000 ota_1, the update slot; 0x3D0000 spiffs, littlefs or fat, files. A legend marks code written by updates, the partition table as 32-byte entries starting AA 50, and data written while running. Notes say that on the ESP32-S3, C3 and later the bootloader starts at 0x0, and with flash encryption on, encrypted regions read back as random-looking bytes."}

| Offset | Contents | Notes |
| --- | --- | --- |
| 0x1000 (ESP32, S2) or 0x0 (S3, C3, C6 and later) | **Second-stage bootloader** | Loaded and run by the ROM |
| 0x8000 | **Partition table** | 32-byte entries; the map of everything else |
| From the table | `nvs`, `otadata`, `phy_init`, app slots, filesystems, custom partitions | Sizes and positions vary by product |

### The partition table

Each entry is 32 bytes:

| Bytes | Field |
| --- | --- |
| 0–1 | Magic `AA 50` |
| 2 | Type: `00` app, `01` data |
| 3 | Subtype: for apps `00` factory, `10`–`1F` ota_0 to ota_15; for data `00` otadata, `01` phy, `02` nvs, `04` nvs_keys, `81` fat, `82` spiffs, `83` littlefs and others |
| 4–7 | Offset (little-endian) |
| 8–11 | Size (little-endian) |
| 12–27 | Label, zero-padded text |
| 28–31 | Flags (bit 0: encrypted) |

An entry starting `EB EB` holds an MD5 of the table. Espressif's `gen_esp32part.py` turns the binary table into a readable CSV:

```text
$ dd if=dump.bin of=ptable.bin bs=1 skip=$((0x8000)) count=3072
$ gen_esp32part.py ptable.bin
# ESP-IDF Partition Table
# Name, Type, SubType, Offset, Size, Flags
nvs,data,nvs,0x9000,16K,
otadata,data,ota,0xd000,8K,
phy_init,data,phy,0xf000,4K,
ota_0,app,ota_0,0x10000,1920K,
ota_1,app,ota_1,0x1f0000,1920K,
storage,data,spiffs,0x3d0000,192K,
```

### App images

Each application starts with an image header: magic byte **`E9`**, a segment count, flash settings and the entry point, then an extended header with the chip ID, then the segments (load address, length, data), a checksum and usually a SHA-256 hash. `esptool.py image_info app.bin` decodes it. The segments load into IRAM, DRAM and the flash-mapped regions; for reverse engineering, the [Firmware reverse engineering](path:firmware-reverse-engineering) workflow applies, with an Xtensa or RISC-V processor module in Ghidra.

## NVS: where the secrets usually are

The **NVS** partition is ESP-IDF's key-value store, and in most ESP32 products it holds the most interesting data: Wi-Fi credentials, cloud tokens, device keys, pairing data. It's a log-structured store in 4 KB pages, the same idea as the key-value logs in [Flash filesystems and layouts](lesson:memory-chips/flash-filesystems-and-layouts):

| Part | Details |
| --- | --- |
| Page header | Page state (empty, active, full, freeing, corrupt), a sequence number, a version and a CRC |
| Entry state bitmap | Two bits per entry: `11` empty, `10` written, `00` erased |
| Entries | 32 bytes: namespace index, type, span, chunk index, CRC32, a 16-byte key, and 8 bytes of data (longer strings and blobs span several entries) |
| Namespaces | Group keys: for example the Wi-Fi driver uses `nvs.net80211`, with keys such as `sta.ssid` and `sta.pswd` |

ESP-IDF includes **`nvs_tool.py`**, which parses a dumped NVS partition and prints every namespace, key and value. Because NVS is log-structured, erased entries (old Wi-Fi networks, rotated tokens) may still be present until the page is reused.

Unless the product enables **NVS encryption** (a separate feature with its own keys partition), NVS values are stored in **plaintext**, even when the rest of the flash is encrypted. Finding a home's Wi-Fi password in a device's NVS is one of the most common ESP32 findings, and it matters most for devices that are discarded, resold or easily stolen. The Lab [Decode an ESP32's NVS](lab:decode-the-nvs) has you recover one.

## Flash encryption

With flash encryption, the ESP32 stores code and marked partitions **encrypted** in flash and decrypts transparently as it reads them. The key is generated on the chip and stored in an **eFuse** block that software can't read back.

| Aspect | Details |
| --- | --- |
| Cipher | AES-256 with an address-based tweak on the original ESP32; **AES-XTS** on S2, S3, C3 and later |
| What's encrypted | Bootloader, partition table, app partitions, and any partition flagged `encrypted`; **not NVS** unless NVS encryption is also on |
| Key | Generated by the chip at first boot, burned into eFuse, read- and write-protected |
| **Development mode** | Encryption on, but plaintext images can still be flashed through download mode (the device re-encrypts them): convenient, and insecure |
| **Release mode** | Download-mode encryption and decryption disabled, the counter eFuse locked: the intended production setting |

A dump of an encrypted product looks random (high entropy everywhere) except for regions that weren't encrypted. A product that shipped in **development mode** can have its firmware replaced over UART.

## Secure boot

| Version | Chips | How |
| --- | --- | --- |
| **Secure Boot v1** | Original ESP32 | AES-based digest of the bootloader; signature (ECDSA) check of the app |
| **Secure Boot v2** | ESP32 revision 3 and later, S2, S3, C3, C6, H2 and others | RSA-3072 PSS (or ECDSA on some parts) signatures over bootloader and app; the **digest of the public key** is burned into eFuse |

The ROM checks the bootloader, and the bootloader checks the app, so only images signed with the product's private key run. Secure Download Mode is enabled with it in release configurations.

## eFuses and Secure Download Mode

**eFuses** are one-time-programmable bits that hold the chip's security configuration. `espefuse.py summary`, run in download mode, shows them. A trimmed example from an original ESP32 with nothing enabled:

```text
Security fuses:
FLASH_CRYPT_CNT (BLOCK0)          Flash encryption mode counter        = 0 R/W (0b0000000)
ABS_DONE_1 (BLOCK0)               Secure boot V2 is enabled             = False R/W (0b0)
JTAG_DISABLE (BLOCK0)             Disable JTAG                          = False R/W (0b0)
DISABLE_DL_ENCRYPT (BLOCK0)       Disable flash encryption in download  = False R/W (0b0)
UART_DOWNLOAD_DIS (BLOCK0)        Disable UART download mode            = False R/W (0b0)
```

| eFuse (ESP32 names; later chips differ) | Meaning when set |
| --- | --- |
| `FLASH_CRYPT_CNT` | An odd number of bits set: flash encryption is on |
| `ABS_DONE_0` / `ABS_DONE_1` | Secure Boot v1 / v2 enabled |
| `JTAG_DISABLE` | JTAG permanently off |
| `DISABLE_DL_ENCRYPT`, `DISABLE_DL_DECRYPT`, `DISABLE_DL_CACHE` | Download mode can't use the flash encryption hardware (release mode) |
| `UART_DOWNLOAD_DIS` | Download mode disabled entirely |
| Key blocks shown as read-protected | Keys can't be read by software |

**Secure Download Mode** (an eFuse on newer chips) limits the ROM to a handful of commands: it can still write new (signed, encrypted) images, but can't read flash or memory, so `read_flash` fails. Even without it, a release-mode encrypted product gives only ciphertext.

## Chip revisions and published research

In 2019, published fault-injection research showed that the original ESP32's secure boot and flash encryption could be bypassed with voltage glitching on early silicon revisions, and in some cases the keys extracted. Espressif responded with **revision 3 (ECO3)** hardware and Secure Boot v2. Record the revision `esptool.py chip_id` reports (for example "Chip is ESP32-D0WD-V3 (revision v3.0)") alongside the eFuse state: protections on older revisions are weaker against an attacker with physical access and equipment.

## An ESP32 assessment checklist

| Check | How | Finding if |
| --- | --- | --- |
| Download mode reachable | GPIO0 or BOOT pad; boot log | Expected; note it |
| Flash readable in clear | Dump with esptool or a clip; check entropy | Plaintext firmware (no flash encryption) |
| Flash encryption mode | eFuse summary | Development mode in a shipped product |
| Secure boot | eFuse summary; try an unsigned image only if authorised and recoverable | Disabled |
| JTAG | eFuse summary | Enabled in production |
| NVS contents | Dump, then `nvs_tool.py` | Wi-Fi passwords, tokens or keys in plaintext |
| Chip revision | `esptool.py chip_id` | Old revision relied on for physical-attack resistance |
| Per-device secrets | Compare two units' NVS | Shared keys or tokens across all units |

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Reading the bootloader at 0x1000 on an ESP32-C3 | Wrong offsets | Check the chip: newer parts start at 0x0 |
| Assuming flash encryption covers NVS | Missing plaintext Wi-Fi credentials | NVS encryption is separate |
| Burning eFuses on a device to test something | Irreversible changes | Read eFuses; never write them during an assessment |
| Trusting secure boot on an old revision against physical attackers | Overrating protection | Record the revision |

## Going further

- **ESP-IDF Programming Guide**: Security (flash encryption, secure boot v2, NVS encryption), Partition Tables, Non-Volatile Storage.
- **esptool documentation**, including `espefuse.py` and image formats.
- **LimitedResults' 2019 ESP32 fault-injection write-ups** and Espressif's security advisories.
- Glossary: [eFuse](term:efuse), [secure boot](term:secure-boot).

## Recap

- ESP32 firmware lives in external flash: bootloader at 0x1000 (0x0 on newer parts), partition table at 0x8000 with 32-byte `AA 50` entries, then NVS, otadata, phy_init, app slots and filesystems.
- App images start with `E9`; `esptool.py image_info` and `gen_esp32part.py` decode the formats.
- NVS is a log-structured key-value store that often holds Wi-Fi passwords and tokens, in plaintext unless NVS encryption is on.
- Flash encryption uses an eFuse key; development mode still accepts plaintext images, release mode doesn't.
- Secure Boot v2 checks RSA or ECDSA signatures against a key digest in eFuse; Secure Download Mode blocks reads.
- Check eFuses with `espefuse.py summary` and the chip revision with `esptool.py chip_id`; never burn eFuses during an assessment.
