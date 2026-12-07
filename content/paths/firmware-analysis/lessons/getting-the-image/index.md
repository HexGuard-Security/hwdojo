---
title: "Getting the firmware"
summary: The four ways to get a device's firmware, from the vendor's download page to the flash chip itself, and how to tell whether what you have is complete.
minutes: 15
status: draft
---
## Start with the easiest route

Firmware analysis begins with a file: an **image** of the software a device runs. There are four common ways to get one, and they get harder in order. Always try the easy ones first. A vendor's download page costs you nothing, while desoldering a chip costs an afternoon and some risk.

::figure[Four routes to a firmware image, from easiest to hardest. The last two need the device on your bench.]{src="./routes.svg" alt="Four boxes in a row with an arrow labelled 'more effort' underneath. 1, Download: the vendor's support page or update server. 2, Capture: the device fetching an update over the network. 3, Console or bootloader: reading flash through a UART shell or U-Boot. 4, The chip: reading the flash directly with a programmer."}

| Route | What you get | Effort | Risk to the device | Needs |
| --- | --- | --- | --- | --- |
| Download | The update image, usually without bootloader or settings | Minutes | None | A browser |
| Capture | The same, for products with no public download | An hour | None | A network you control |
| Console or bootloader | Every flash partition the system can see | An hour or more | Low | Console access |
| Read the chip | Everything: bootloader, settings, per-device data | An afternoon | Low to medium | Programmer, clip or hot air |
| Debug port (microcontrollers) | Internal flash and RAM, if not locked | An hour | Low | Debug probe |

Microcontroller devices are a special case: their firmware usually lives **inside** the chip, so there's no flash chip to read. The routes are the vendor's update file (often Intel HEX, Motorola S-record, a DFU file or a raw binary), the debug port as in [Debug ports: JTAG and SWD](lesson:wired-interfaces/jtag-and-swd), or the chip's built-in bootloader if it allows reads.

## 1. Download it

Many vendors publish firmware for their products, so customers can update by hand. Look on the product's **support or downloads page**, and search for the model number with words like "firmware" or "update". Older versions are often still available, which is useful: a version from before a security fix shows you what was fixed.

Some products have **no** public download, but their companion app or the device itself knows where updates live. That leads to the second route.

What you download may not be the raw image. Expect:

- **Archives** (ZIP, tar) wrapping the real file.
- **Vendor update packages**: a header with a version, a model check and a checksum, followed by the image itself.
- **Partial updates** that replace one part, such as the application, but not the bootloader.
- **Encrypted or signed packages.** Signing only proves who made the file; you can still read it. Encryption hides its contents until you find the key, which usually means getting the image another way. The [Encrypted and signed images](lesson:firmware-analysis/encrypted-and-signed-images) Lesson covers both.

Common formats you'll meet:

| Format | Recognise it by | Found in |
| --- | --- | --- |
| uImage (legacy U-Boot image) | Magic `27 05 19 56` at the start; a 64-byte header with a name and load address | Routers, cameras, older embedded Linux |
| FIT image | A device tree blob (magic `D0 0D FE ED`) containing kernel, device tree and ramdisk | Newer U-Boot-based devices, often signed |
| TRX | Magic `HDR0` | Broadcom-based routers |
| Vendor headers | A model string, a version and a checksum in the first few hundred bytes, then a known format | Most consumer devices |
| Android-style OTA ZIP | A ZIP with `payload.bin` or partition images | Android-based devices, set-top boxes |
| Intel HEX, S-record | Text lines starting with `:` or `S1`/`S3` | Microcontroller updates |
| DFU file | A `DfuSe` prefix or a 16-byte suffix ending in `UFD` | USB-updated microcontrollers |
| Raw binary | No header at all | Chip dumps, microcontroller images |

**GPL source releases** are worth fetching too. Devices built on Linux and other GPL software must offer their source for those parts; vendors publish "GPL code" archives that show the exact kernel version, configuration and build scripts, and sometimes the vendor's own tools for packing images.

## 2. Capture an update

A device that updates itself has to download the new image from somewhere. If you can watch its network traffic, you can often see where. Put the device on a network you control, and use a tool such as **Wireshark** on a machine between the device and the internet, or check your router's logs. Then trigger an update check from the device's settings page or app.

Update checks that still use plain HTTP show the download address directly. Most now use HTTPS, which hides the address in transit, but the server name still shows in the connection and DNS requests, and the companion app often contains the full URL in plain text. Fetch the file yourself once you know where it is.

## 3. Ask the device

If you have access to the device's console, it may be willing to hand over its own flash:

- **A Linux shell** can read the flash partitions directly. `cat /proc/mtd` lists them, and each one appears as `/dev/mtdN` or `/dev/mtdblockN`. Copy them to a USB stick, a network share, or print them over the console as hex and capture the output.

  ```
  # cat /proc/mtd
  dev:    size   erasesize  name
  mtd0: 00030000 00010000 "u-boot"
  mtd1: 00010000 00010000 "u-boot-env"
  mtd2: 00010000 00010000 "factory"
  mtd3: 00fa0000 00010000 "firmware"
  mtd4: 00010000 00010000 "config"
  # dd if=/dev/mtd2 of=/tmp/factory.bin
  ```

  Partitions on eMMC-based devices appear as `/dev/mmcblk0p1` and so on, listed in `/proc/partitions`. Copy each partition separately and note its name and size: the partition table is part of what you're recording.
- **A bootloader prompt**, such as U-Boot's, can usually read flash into RAM and dump RAM as hex (`sf read`, `nand read`, then `md`). It's slow over a serial line, but it works when nothing else does.

The [UART console Lesson](lesson:wired-interfaces/uart-consoles) shows how to reach these prompts.

## 4. Read the chip

When there's no download, no captured update and no usable console, read the flash chip itself. For the small SPI flash chips in most routers and cameras, that means a test clip and a programmer, or taking the chip off the board. The [SPI and flash chips Lesson](lesson:wired-interfaces/spi-flash) covers how, and how to make sure your read is good.

Reading the chip has one advantage over every other route: you get **everything**. That includes the bootloader, the device's own settings, and any partitions an update would never touch, such as factory calibration data and per-device keys.

## Is it complete?

Before you start taking an image apart, check what you've got:

- **Size.** A full chip dump should be exactly the chip's capacity: 4, 8, 16 or 32 MiB for typical SPI flash. A downloaded update is usually smaller, because it leaves out the bootloader and settings.
- **Is it all FF or 00?** A file that is mostly one value is a bad read, or a blank chip.
- **Does it read the same twice?** For chip reads, compare two dumps' SHA-256 hashes, as in the SPI Lesson.
- **Is there text in it?** `strings -n 8 image.bin | head -50` should show something recognisable: a bootloader name, a kernel version, file paths. If it shows nothing at all, the image may be compressed or encrypted, which the next Lesson helps you tell apart.

A first look at a good chip dump:

```
$ ls -l router.bin
-rw-r--r-- 1 me me 16777216 router.bin           ← exactly 16 MiB
$ sha256sum router.bin
9f2c…e41a  router.bin
$ xxd router.bin | head -2
00000000: ff00 0010 0000 0000 fd00 0010 8d00 0010  ← code: a MIPS boot vector
00000010: 0000 0000 0000 0000 0000 0000 0000 0000
$ strings -n 8 router.bin | head -5
U-Boot 2016.05 (Mar 04 2022 - 10:22:31 +0800)
Hit any key to stop autoboot: %2d
Linux-4.14.180
...
```

Keep the **original file untouched** and work on copies. Record where each image came from, its size and its SHA-256 hash in your notes, so you can always say which version a finding came from.

## The legal side

Downloading firmware a vendor publishes is normally fine. Analysing devices and firmware you own is generally lawful in most places for research and interoperability. Even so, licence agreements and local law vary, so read [Legal and ethical ground rules](lesson:getting-started/legal-and-ethics) again before you publish what you find. Never pull firmware from devices or servers you don't have permission to access.

## Going further

- Look up your device's GPL source release and compare its kernel version with the boot log.
- Collect several versions of the same product's firmware: comparing them is how you find what changed (see [Diffing firmware updates](lesson:advanced-firmware-reverse-engineering/diffing-firmware-updates)).

## Recap

- Try the easy routes first: download, then capture an update, then the console, and only then the chip.
- Updates may be wrapped in vendor headers, signed or encrypted. Chip reads get everything, including settings and per-device data.
- Check size, emptiness, repeatability and visible text before analysis.
- Keep the original untouched, and note each image's source and hash.
- Microcontroller firmware usually lives inside the chip: use the update file, the debug port or the chip's bootloader.
- Recognise common formats by their magic bytes (uImage, FIT, TRX, HEX), and fetch the vendor's GPL source release.
