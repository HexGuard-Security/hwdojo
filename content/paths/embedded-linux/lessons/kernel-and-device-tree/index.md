---
title: The kernel and its device tree
summary: Find and identify the kernel in a firmware image, read its version, configuration and command line, then read the device tree that describes the board's hardware (UARTs, buses, chips, GPIOs and flash partitions), extract and decompile it with dtc, and use it as a map of the device.
minutes: 25
status: draft
---
## Two halves of one picture

The Linux kernel is generic: the same source runs on thousands of boards. What makes it work on one particular board is the **device tree**, a data structure that lists the hardware: which UARTs, I2C and SPI buses, chips at which addresses, GPIOs, LEDs, buttons and flash partitions are there. The bootloader hands the kernel both.

For an assessor, the kernel tells you the age and configuration of the software, and the device tree is a **map of the hardware** written by the people who designed the board. It often names chips you couldn't identify from their markings, and sometimes describes things the running system never mentions.

## Finding the kernel

| Format | Recognise it by | Notes |
| --- | --- | --- |
| Legacy uImage | Header magic `27 05 19 56`, an image name such as `Linux-5.4.179` | Payload usually LZMA or gzip compressed |
| FIT image | `D0 0D FE ED` followed by `images` and `kernel` node names | Kernel, DTBs and initramfs inside |
| zImage (32-bit Arm) | Magic `0x016F2818` at offset 0x24 | Self-decompressing |
| arm64 Image | `ARM\x64` magic at offset 0x38 | Usually gzip-compressed in flash (`Image.gz`) |
| Raw compressed kernel | binwalk finds LZMA or gzip data, then `Linux version` inside once decompressed | Common in MIPS routers |

Once decompressed, the **version string** says a lot:

```text
$ strings vmlinux | grep "Linux version"
Linux version 4.4.60 (jenkins@build-07) (gcc version 5.4.0 (Linaro GCC 5.4-2017.01)) #2 SMP PREEMPT Tue Jun 1 10:22:41 CST 2021
```

That's a kernel series that went end-of-life years before this build, compiled by a vendor's CI. Record the version: it's the starting point for checking known vulnerabilities, and an old kernel is a common finding in its own right.

### The kernel's configuration

If the kernel was built with `CONFIG_IKCONFIG`, its whole configuration is embedded, and the kernel tree's `scripts/extract-ikconfig` pulls it out of an image; on a running system it's `/proc/config.gz`. The configuration tells you which drivers, filesystems and security features (covered in [Hardening embedded Linux](lesson:embedded-linux/hardening-embedded-linux)) were built in.

### The command line

The kernel command line comes from the bootloader's `bootargs`, from the device tree's `/chosen/bootargs`, or is compiled in. On a running system it's in `/proc/cmdline`. It usually sets the console, the root filesystem and its type, and sometimes debugging or init options. Look for options that weaken the system, such as verbose debug output on a production console or disabled security modules.

## The device tree

The source form, **DTS**, is a tree of nodes with properties:

::figure[Device tree nodes and the hardware they describe: a UART at its address, an EEPROM at its I2C address, and the flash partitions, including ones the running system never uses.]{src="./dt-to-hardware.svg" alt="On the left, device tree source: a serial node at 1e000c00 compatible with ns16550a, reg 0x1e000c00 size 0x100, status okay; an i2c node containing eeprom@50, compatible atmel,24c02, reg 0x50; a partitions node with a factory partition at 0x40000; and a chosen node with bootargs console=ttyS0. Dashed lines link them to the hardware on the right: a UART at 0x1E000C00 (the serial console), a 24C02 EEPROM at address 0x50 on I2C, and the flash partitions, every one, even unused ones."}

| Element | Example | Meaning |
| --- | --- | --- |
| Node name and unit address | `serial@1e000c00`, `eeprom@50` | What it is, and where |
| `compatible` | `"atmel,24c02"` | Which driver handles it: often the exact part, vendor first |
| `reg` | `<0x50>`, `<0x1e000c00 0x100>` | Address (and size) on its parent bus |
| `status` | `"okay"` or `"disabled"` | Whether the kernel uses it |
| `interrupts`, `gpios` | `<&gpio 12 0>` | Wiring to interrupt lines and GPIO pins |
| Labels and phandles | `serial0:`, `&serial0` | References between nodes |
| `/aliases` | `serial0 = &uart0;` | Which UART is ttyS0 |
| `/chosen` | `bootargs`, `stdout-path` | Command line and console |
| `partitions` with `compatible = "fixed-partitions"` | Child nodes with `label` and `reg` | The flash map |

### Where to find it

| Location | How to get it |
| --- | --- |
| A separate flash partition or file (`*.dtb`) | Carve it out |
| Appended to the kernel image | Search for `D0 0D FE ED` after the kernel |
| Inside a FIT image | `dumpimage -T flat_dt -p <n> -o board.dtb image.itb`, or decompile the whole FIT |
| On a running system | `/sys/firmware/fdt` (the blob) or `/proc/device-tree` (as files) |

A DTB's header is big-endian: magic `D0 0D FE ED`, then the **total size** in the next four bytes, which tells you exactly how much to cut:

```text
$ binwalk dump.bin | grep -i "device tree"
49152   0xC000   Flattened device tree, size: 859 bytes, version: 17
$ dd if=dump.bin of=board.dtb bs=1 skip=49152 count=859
$ dtc -I dtb -O dts -o board.dts board.dtb
$ grep -A3 "partitions" board.dts
```

`dtc` is the device tree compiler, in the `device-tree-compiler` package on most distributions. It also works backwards (`-I dts -O dtb`) if you need to build one.

### What a device tree tells an assessor

| In the tree | Why it matters |
| --- | --- |
| UART nodes and `/aliases` | Which UART is the console; others may be enabled but unused |
| I2C and SPI child nodes with `compatible` strings | Exact parts: EEPROMs, secure elements, TPMs, sensors, flash chips you couldn't read the marking of |
| `status = "disabled"` peripherals | Hardware present on the board but not used, sometimes a debug interface |
| GPIO-controlled lines | Reset lines, write-protect pins, boot-mode pins, LEDs and buttons |
| Partitions | The authoritative flash map, including partitions the running system doesn't mount or the boot log doesn't list |
| Vendor properties (`vendor,something`) | Hints about formats, keys and factory data |
| Watchdog, crypto and secure-world nodes | What protections the hardware offers |

The Lab [Find the hidden partition](lab:find-the-hidden-partition) is built on the last two rows: a router whose device tree describes a partition its boot log doesn't mention.

## Kernel modules

Drivers not built into the kernel are **modules** (`.ko` files) under `/lib/modules/<version>/`. Vendors often ship proprietary modules for Wi-Fi, switches, hardware acceleration or their own features. They're worth reverse engineering: vendor kernel code runs with full privileges and is less reviewed than mainline Linux. `modinfo` shows their names, versions and parameters; `strings` and Ghidra do the rest.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Cutting a DTB without reading its size | dtc errors | Use the total size in the header |
| Assuming the boot log shows every partition | Missing data | Read the device tree's partitions |
| Ignoring `status = "disabled"` nodes | Missing hardware that's present | List them separately |
| Recording "Linux 4.4" without the full version | Can't check vulnerabilities precisely | Record the full string and build date |

## Going further

- **The Devicetree Specification** (devicetree.org) and the kernel's `Documentation/devicetree/bindings/`.
- **Bootlin's "Device Tree for Dummies"** slides.
- **extract-ikconfig** and **vmlinux-to-elf** for working with kernel images.
- Glossary: [SoC](term:soc), [magic bytes](term:magic-bytes).

## Recap

- Find kernels by their formats (uImage, FIT, zImage, arm64 Image, raw compressed); the version string dates the software.
- The kernel's configuration (IKCONFIG) and command line show built-in features and boot options.
- The device tree maps the hardware: nodes with `compatible`, `reg` and `status`, aliases, chosen and fixed partitions.
- DTBs start `D0 0D FE ED` with their size next; extract with dd and decompile with `dtc -I dtb -O dts`.
- Device trees reveal exact parts, unused peripherals, GPIO roles and the full flash map, including partitions nothing else mentions; vendor kernel modules deserve reverse engineering.
