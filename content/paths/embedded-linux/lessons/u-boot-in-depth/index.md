---
title: U-Boot in depth
summary: "The bootloader on almost every embedded Linux device, from its environment, boot command and kernel arguments to its commands and image formats, why an open U-Boot console means control of the device, and the configuration options that lock it down: no interruption, a write-listed environment and FIT signature verification."
minutes: 25
status: draft
---
## The most important program you rarely see

**U-Boot** (Das U-Boot) is the bootloader on the vast majority of embedded Linux devices. Between the first stage and the kernel, it decides what runs: it reads its settings, loads the kernel and device tree from flash, eMMC or the network, optionally checks their signatures, and passes the kernel its command line. Whoever controls U-Boot's behaviour controls everything that follows, so it's one of the first things to understand on any device you assess.

## The environment

U-Boot's settings are **environment variables**, kept in a flash partition (or a fixed built-in default). [Flash filesystems and layouts](lesson:memory-chips/flash-filesystems-and-layouts) covers the format: a CRC32 followed by `name=value` strings.

| Variable | Meaning |
| --- | --- |
| `bootcmd` | The commands run at autoboot: load images and boot them |
| `bootargs` | The **kernel command line**: console, root filesystem, and options that change how the kernel and init behave |
| `bootdelay` | Seconds to wait for a key before autoboot; `-1` waits forever, `-2` boots without checking for a key |
| `mtdparts` | The flash partition map, passed to the kernel |
| `ethaddr`, `ipaddr`, `serverip` | Network settings for TFTP loading |
| `loadaddr`, `fdt_addr_r`, `kernel_addr_r` | RAM addresses for images |
| Vendor variables | Region codes, serial numbers, debug flags, "factory mode" switches |

From a running Linux system, `fw_printenv` (from U-Boot's tools) reads the environment if `/etc/fw_env.config` points at it. In a dump, `strings` on the environment partition shows it immediately. A **redundant** environment keeps two copies with a flag byte saying which is newer.

## Commands

At U-Boot's prompt, commands do everything the bootloader can:

| Command | Does |
| --- | --- |
| `help`, `version`, `bdinfo` | List commands; version; board information |
| `printenv`, `setenv`, `saveenv` | Read, change and store the environment |
| `sf probe`, `sf read`, `sf write`, `sf erase` | SPI flash access |
| `nand read`, `nand dump`, `mmc read`, `ubi part` | NAND, eMMC and UBI access |
| `md`, `mw`, `cp`, `cmp` | Display, write, copy and compare memory |
| `tftpboot`, `dhcp`, `loady` | Load files over the network or the serial line |
| `bootm`, `bootz`, `booti` | Boot a uImage or FIT, a zImage, or an arm64 Image |
| `run <var>` | Run the commands stored in a variable |

That list explains the security point: **an interactive U-Boot console has complete control of the device.** It can read and write all memory and flash, load arbitrary images from the network, and change the kernel command line, which determines how the kernel starts and what it runs as its first process. A reachable, unprotected U-Boot console is therefore a serious finding on any device where physical access matters, and it's also why [reading flash through the bootloader](lesson:memory-chips/in-circuit-or-chip-off) works so well.

## Image formats

| Format | Booted with | Contains | Verification |
| --- | --- | --- | --- |
| **Legacy uImage** | `bootm` | One image with a 64-byte header (magic `27 05 19 56`) | CRC32 only |
| **zImage** / **Image** | `bootz` / `booti` | A raw kernel; device tree loaded separately | None by itself |
| **FIT** (Flattened Image Tree) | `bootm` | Kernel, device trees, initramfs and **configurations** that combine them, in a device-tree-format container (magic `D0 0D FE ED`) | Hashes per image; **signatures** over images or, better, configurations |
| **Android boot.img** | `bootm` / vendor commands | Kernel, ramdisk, sometimes a DTB | Android Verified Boot (AVB) |

`dumpimage -l` (from U-Boot's tools) lists a uImage's or FIT's contents, and `mkimage -l` does the same for FIT images.

## Verified boot

U-Boot's **verified boot** checks signed FIT images before booting them:

| Piece | Role |
| --- | --- |
| A key pair | The vendor signs with the private key, kept offline |
| The public key | Embedded in U-Boot's **own control device tree**, inside the U-Boot image |
| `required = "conf"` on the key | U-Boot refuses anything not signed by it |
| **Configuration signatures** | Sign the combination of kernel, device tree and initramfs together, so an attacker can't mix a signed kernel with a different signed device tree |
| A verified U-Boot | The chain only holds if the stage before U-Boot (ROM or SPL) verifies U-Boot itself, since the public key lives inside it |

Verified boot that signs only individual images (not configurations), or that doesn't mark the key as required, has been shown to be bypassable. And verified boot does nothing if the console lets someone boot an unsigned image by hand or change the boot command.

## Locking U-Boot down

::figure[U-Boot's autoboot path and the three decisions to harden: the environment it trusts, whether the countdown can be interrupted, and whether images must be signed.]{src="./autoboot.svg" alt="A flow: load environment and check its CRC; a bootdelay countdown asks whether a key or password was pressed; if yes, an interactive console with full control of the device; if no, run bootcmd and load images; then check whether the signature is valid before booting the kernel. Notes on hardening: the environment built in, or only a write-list of variables accepted from flash; a countdown that can't be interrupted, or a strong password stored as a hash, and no console in production; images as FIT with signed configurations and the public key in U-Boot's own device tree, marked required."}

| Risk | Hardening |
| --- | --- |
| Interrupting autoboot | `CONFIG_BOOTDELAY=-2` (no check for a key), or `CONFIG_AUTOBOOT_KEYED` with a strong password stored as a SHA-256 hash (`CONFIG_AUTOBOOT_STOP_STR_SHA256`) |
| Using the console at all | Remove the command line (`CONFIG_CMDLINE` off), or silence the console in production (`CONFIG_SILENT_CONSOLE`) |
| A tampered environment in flash | Build the environment in (`CONFIG_ENV_IS_NOWHERE`), or accept only a **write-list** of harmless variables from flash (`CONFIG_ENV_WRITEABLE_LIST`, `CONFIG_ENV_ACCESS_IGNORE_FORCE`) |
| Unsigned or modified images | Signed FIT configurations with a required key, and a verified U-Boot |
| Loading over the network | Remove TFTP and other loaders from production builds |
| Parser bugs | Keep U-Boot current: its filesystem, network and image parsers have had published memory-safety vulnerabilities |
| Factory and debug variables | Remove them, or make sure the production U-Boot ignores them |

## Assessing U-Boot

| Check | How | Finding if |
| --- | --- | --- |
| Version and build date | Boot log, `strings` on the U-Boot partition | Old versions with known vulnerabilities |
| Autoboot | Boot log: delay and prompt | Interruptible without a strong password |
| Console | Boot log | Enabled with the full command set in production |
| Environment | Dump the partition; check which variables U-Boot honours | Writable from Linux (`fw_setenv`) and trusted at boot, so a compromised system can persist changes to the boot process |
| Image verification | Boot log messages; FIT contents with `dumpimage -l` | CRC only, or images (not configurations) signed, or key not required |
| Chain below U-Boot | SoC documentation; boot ROM settings | U-Boot itself not verified, so its embedded key can be replaced |

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Treating `bootdelay=0` as locked | Some builds still check for a key at 0 | Look for `-2`, a keyed autoboot, or no console |
| Taking FIT hashes for signatures | Overrating verified boot | Look for `signature` nodes and a required key |
| Ignoring the environment's write path from Linux | Missing a persistence route | Check `fw_env.config` and which variables are honoured |
| Changing a device's environment during an assessment without a plan | A device that won't boot | Dump it first; change only what's agreed, and know how to restore it |

## Going further

- **The U-Boot documentation**: environment, verified boot (`doc/usage/fit/signature.rst`), and autoboot options.
- **Bootlin's U-Boot training slides**.
- **Published research on FIT signature bypasses** (search "U-Boot verified boot vulnerability") shows why configuration signatures matter.
- Glossary: [bootloader](term:bootloader), [secure boot](term:secure-boot).

## Recap

- U-Boot loads and starts the kernel according to its environment: `bootcmd`, `bootargs`, `bootdelay`, `mtdparts` and vendor variables, stored with a CRC.
- Its commands read and write memory and flash, load images and change the kernel command line: an open console is control of the device.
- Images are legacy uImages (CRC only), raw kernels, FIT images or Android boot images; only signed FIT configurations with a required key give verified boot.
- Harden with no autoboot interruption (or a hashed password), no production console, a built-in or write-listed environment, signed FIT configurations and a verified U-Boot.
- Assess version, autoboot, console, environment trust and image verification, and record them as findings or positive observations.
