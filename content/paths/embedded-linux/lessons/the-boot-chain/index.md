---
title: The boot chain
summary: "Follow an embedded Linux device from power-on to running services: boot ROM, first-stage loader, U-Boot, kernel, device tree and init, where each lives in flash, and how to read every stage from an annotated boot log."
minutes: 20
status: draft
---
## Five programs before the first service

When you plug in a router, at least five different programs run before its web interface answers. Each one sets up a little more of the hardware and loads the next. Knowing the chain tells you where each piece lives in a [flash dump](lesson:memory-chips/memory-families), what the serial console shows at each step, and where a device can enforce (or fail to enforce) that only the vendor's code runs.

::figure[The embedded Linux boot chain. Each stage loads the next, and in a secure boot chain also verifies it before handing over control.]{src="./boot-chain.svg" alt="Five boxes in a row: Boot ROM (in the SoC, fixed at manufacture), First stage (SPL or TF-A, sets up DRAM), U-Boot (bootloader, loads kernel and DTB), Kernel (with its device tree; drivers, mounts root) and init (PID 1, starts the services). Arrows join them, each with a dashed 'verify?' link. A note says the ROM is trusted because it can't change; everything after is only as trustworthy as the check the previous stage made, and one stage that loads its successor without verifying it breaks the chain for everything that follows."}

| Stage | Lives in | Does | Typical names |
| --- | --- | --- | --- |
| **Boot ROM** | Mask ROM inside the SoC | Reads boot-mode straps, loads the first stage from flash, eMMC, SD, USB or UART; may verify its signature | Vendor-specific |
| **First stage** | The start of flash, or eMMC boot partition | Initialises DRAM (the ROM can only use on-chip SRAM), then loads U-Boot | U-Boot SPL, TF-A BL2, vendor "preloader" |
| **Secure firmware** (Arm, optional) | Flash | Runs in the secure world: TrustZone services, power management | TF-A BL31, OP-TEE |
| **Bootloader** | Flash | Initialises more hardware, reads its environment, loads kernel, device tree and sometimes an initramfs, passes the command line | U-Boot (almost always), Barebox, CFE on old Broadcom, vendor loaders |
| **Kernel** | Flash partition or a FIT image | Probes hardware from the device tree, mounts the root filesystem, starts init | Linux, as uImage, zImage, Image or inside a FIT |
| **init** | Root filesystem | PID 1: runs start-up scripts and services | BusyBox init, procd (OpenWrt), systemd, sysvinit |

## Reading the boot log

The serial console usually prints every stage. Here's a trimmed, annotated log from a typical router:

```text
U-Boot SPL 2020.01 (Mar 03 2022 - 10:12:44 +0800)        ← first stage: version and build date
DRAM:  128 MiB                                           ← DRAM initialised
Trying to boot from SPI

U-Boot 2020.01 (Mar 03 2022 - 10:12:44 +0800)            ← the full bootloader
CPU:   MediaTek MT7621AT ver 1, eco 3                    ← the SoC
SF: Detected w25q128 with page size 256 Bytes, erase size 64 KiB, total 16 MiB
Hit any key to stop autoboot:  0                         ← the autoboot window (0 seconds here)
## Booting kernel from Legacy Image at 80c00000 ...      ← a uImage loaded into RAM
   Image Name:   Linux-5.4.179
   Verifying Checksum ... OK                             ← a CRC, not a signature
Starting kernel ...

[    0.000000] Linux version 5.4.179 (builder@ci) (gcc version 8.4.0) #0 SMP
[    0.000000] Kernel command line: console=ttyS0,115200 rootfstype=squashfs,jffs2
[    0.912345] 5 fixed-partitions partitions found on MTD device spi0.0
[    0.912400] 0x000000000000-0x000000030000 : "u-boot"
[    0.913000] 0x000000030000-0x000000040000 : "u-boot-env"
[    0.913500] 0x000000040000-0x000000050000 : "factory"
[    0.914100] 0x000000050000-0x000000f80000 : "firmware"
[    0.914600] 0x000000f80000-0x000001000000 : "rootfs_data"
[    2.101234] VFS: Mounted root (squashfs filesystem) readonly on device 31:4.
[    2.130000] Run /sbin/init as init process                ← PID 1
procd: - early -
procd: - init -                                          ← OpenWrt's init system
```

| Line | What it tells you |
| --- | --- |
| Bootloader versions and dates | Age, and which known vulnerabilities might apply |
| CPU and flash lines | The SoC and memory: datasheets to find, tools to use |
| The autoboot prompt | Whether the bootloader console can be reached, and for how long |
| "Verifying Checksum" vs signature messages | Whether the kernel is authenticated or just checked for corruption |
| Kernel version and command line | Age; root filesystem type; console settings; sometimes debug options |
| MTD partition lines | The flash map: where to carve each part of a dump |
| The root mount | Read-only SquashFS plus a writable overlay is the usual pattern |
| The init line | Which init system, so where start-up scripts live |

Save the whole log as evidence. Comparing it with a dump answers many questions without any further access.

## Where it all lives

| Device | Typical storage | Notes |
| --- | --- | --- |
| Small routers, cameras | One SPI NOR flash, 8–32 MB | Everything in MTD partitions; see the layout above |
| Larger routers, gateways | SPI NAND or raw NAND, 128 MB – 1 GB | UBI volumes for kernel and root filesystem, often A and B copies |
| NVRs, smart displays, head units | eMMC | GPT partitions; boot partitions hold the first stages |
| Development-style boards | SD card | Everything on the card |

[Flash filesystems and layouts](lesson:memory-chips/flash-filesystems-and-layouts) shows how to recover the partition map from the log, the kernel command line or the device tree when the console isn't available.

## Variations you'll meet

| Variation | What changes |
| --- | --- |
| **FIT images** | Kernel, device tree and initramfs packed into one image with hashes and, optionally, signatures |
| **initramfs** | A small root filesystem in RAM, loaded with the kernel; it may be the whole system, or just mount the real root |
| **A/B (dual) images** | Two copies of kernel and root filesystem; the bootloader picks one based on a flag and boot counters |
| **Android-style boot** | boot.img with a kernel and ramdisk, verified boot (AVB), separate system and vendor partitions |
| **No console output** | Production builds often silence the console; the chain is the same, just harder to see |

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Reading only the kernel's part of the log | Missing bootloader versions and the autoboot window | Capture from power-on |
| Assuming "Verifying Checksum ... OK" means verified boot | Overrating the device | A checksum detects corruption only |
| Trusting the bootloader's partition table over the kernel's | Wrong offsets | The kernel (from the device tree or mtdparts) is authoritative |
| Forgetting the first stage and secure firmware | Missing where the chain of trust starts | Identify every stage before U-Boot |

## Going further

- **Bootlin's embedded Linux training materials** (free slides) cover the boot chain in depth.
- **The U-Boot and Trusted Firmware-A documentation**.
- [Reading a boot log](article:reading-a-boot-log) for more annotated examples.

## Recap

- Boot ROM, first stage (SPL or TF-A), optional secure firmware, U-Boot, kernel with its device tree, then init: each loads the next.
- The boot log shows every stage: versions, SoC, flash, autoboot window, image verification, kernel command line, partitions, root mount and init.
- A checksum isn't a signature; each stage must verify the next for a chain of trust to hold.
- Storage ranges from one SPI NOR to NAND with UBI or eMMC with GPT; the layout comes from the log, command line or device tree.
- FIT images, initramfs, A/B layouts and Android boot images are common variations on the same chain.
