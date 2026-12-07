---
title: Hardening embedded Linux
summary: What a well-built embedded Linux device does at every layer, from hardware debug locks and secure boot through a locked U-Boot, a hardened kernel and a verified read-only root filesystem, to least-privilege services and signed updates, as a checklist for both building and assessing devices.
minutes: 20
status: draft
---
## From findings to recommendations

The previous Lessons pointed out weaknesses at each stage. This one collects what **good** looks like, layer by layer, so you can recommend specific fixes in a report and recognise a well-built device when you see one. It's also a checklist for anyone building a product.

::figure[Hardening embedded Linux layer by layer, from hardware up to updates. Each layer depends on the ones below it.]{src="./layers.svg" alt="Seven stacked layers from top to bottom: Updates (signed, rollback-protected, timely); Services (least privilege, no debug daemons, firewall); Root filesystem (read-only, dm-verity, no default accounts or shared keys); Kernel (hardening options, signed modules, no /dev/mem); U-Boot (no console, write-listed environment, signed FIT); Boot ROM and first stage (secure boot fuses set, first stage signed); Hardware (debug ports locked, boot straps fixed, secure element). A note says a strong upper layer can't make up for a weak lower one: an open bootloader console bypasses a perfect root filesystem."}

## Hardware and boot

| Control | What it prevents | How to check |
| --- | --- | --- |
| JTAG and SWD disabled or authenticated in production | Halting the SoC and reading memory | Probe the debug port ([Debugging firmware](path:debugging-firmware)) |
| Secure boot fuses set; first stage signed | Replacing early boot code | SoC documentation; boot log messages; fuse state where readable |
| Boot-mode straps fixed (no USB or UART recovery boot without authentication) | Loading code through the ROM's recovery modes | Strap resistors; ROM documentation |
| Keys in a secure element, TPM or TEE, not in flash | Key extraction from a dump | Device tree (secure element nodes); dump review |

## U-Boot

| Control | Setting |
| --- | --- |
| No interruptible autoboot | `bootdelay=-2`, or a hashed password with `AUTOBOOT_KEYED` |
| No production console | `CONFIG_CMDLINE` off or a silent console |
| A trusted environment | Built in, or a write-list of harmless variables |
| Verified images | Signed FIT configurations, a required key, and a verified U-Boot |
| Small attack surface | No TFTP, USB or filesystem commands the product doesn't need |

[U-Boot in depth](lesson:embedded-linux/u-boot-in-depth) explains each.

## Kernel

| Kernel option or setting | Effect |
| --- | --- |
| `CONFIG_STRICT_KERNEL_RWX`, `CONFIG_STRICT_MODULE_RWX` | Kernel code read-only, data non-executable |
| `CONFIG_STACKPROTECTOR_STRONG`, `CONFIG_FORTIFY_SOURCE`, `CONFIG_HARDENED_USERCOPY` | Catch common memory-safety bugs |
| `CONFIG_RANDOMIZE_BASE` (KASLR, where supported) | Harder to exploit kernel bugs |
| `CONFIG_STRICT_DEVMEM` or no `/dev/mem` | Userspace can't read or write physical memory |
| `CONFIG_MODULE_SIG_FORCE` | Only signed kernel modules load |
| `kernel.dmesg_restrict=1`, `kernel.kptr_restrict=2` | Kernel logs and addresses hidden from unprivileged users |
| A supported, patched kernel series | Known vulnerabilities fixed |

The **Kernel Self Protection Project** publishes a recommended configuration, and the `kconfig-hardened-check` tool compares a kernel's configuration (from IKCONFIG or `/proc/config.gz`) against it.

## Root filesystem

| Control | Effect |
| --- | --- |
| Read-only root (SquashFS, or ext4 mounted read-only) | The system can't be modified at runtime |
| **dm-verity** on the root filesystem, with its root hash covered by the signed boot chain | Any change to the root filesystem on flash is detected when the block is read |
| Writable data separated, mounted `noexec` and `nosuid` where possible | Persistent changes can't add executables |
| No default or shared passwords; accounts without shells for services | No universal logins |
| **Per-device secrets**, provisioned at the factory into protected storage | One extracted key doesn't compromise every unit |
| Minimal content: no compilers, debuggers or test tools | Less for an attacker to use |

## Services

| Control | Effect |
| --- | --- |
| Each daemon as its own unprivileged user, with capabilities or seccomp where possible | A bug in one service doesn't give root |
| No telnet; SSH, if needed, key-only and off by default | No password-guessable remote shell |
| A default-deny firewall; management only on the LAN side | Smaller remote attack surface |
| No debug services that a setting, file or GPIO can enable | No hidden backdoor paths |
| Web handlers that never pass input to a shell | No command injection |
| Binaries built with stack protection, NX, PIE and full RELRO | Harder exploitation |

## Updates

| Control | Effect |
| --- | --- |
| Signed update images, verified before writing | Only vendor firmware installs |
| A/B slots with boot counting | Failed updates roll back safely |
| **Rollback protection** (a monotonic version counter in fuses, RPMB or a TPM) | Old vulnerable firmware can't be reinstalled |
| A security update policy and an SBOM | Known vulnerabilities in components get fixed |

Common open-source update frameworks (**SWUpdate**, **RAUC**, **Mender**) implement signing and A/B updates; [OTA updates](lesson:device-ecosystems/ota-updates) covers the wider picture.

## Using this in an assessment

Score each layer as **in place**, **partial** or **missing**, with the evidence for each. A short summary at the top of the report, such as "secure boot: missing; bootloader: open console with 3-second autoboot; root filesystem: read-only, no verity; services: telnet enabled by a factory flag", tells the vendor where to start. Recommend fixes from the bottom up: an open bootloader or unlocked debug port undoes every control above it, so those come first.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Recommending service fixes while the bootloader is open | Effort spent where it doesn't help | Fix lower layers first |
| Treating a read-only root as verified | Offline modification of the flash goes undetected | dm-verity under a signed boot chain |
| Ignoring per-device secrets | One teardown compromises every unit | Provision unique keys into protected storage |
| Signed updates without rollback protection | Downgrade to vulnerable versions | A monotonic counter in hardware |

## Going further

- **Kernel Self Protection Project** recommended settings and **kconfig-hardened-check**.
- **The Yocto Project's security documentation** and **OpenWrt's security pages**.
- **ETSI EN 303 645** (consumer IoT security) and **IEC 62443-4-2** (industrial components) for requirement-level checklists.
- **The kernel's dm-verity documentation** and **U-Boot verified boot**.

## Recap

- Harden from the bottom up: hardware debug locks and secure boot, then U-Boot, kernel, root filesystem, services and updates.
- U-Boot: no interruptible autoboot or console, a trusted environment, signed FIT configurations.
- Kernel: strict RWX, stack protection, no /dev/mem, signed modules, restricted logs, a supported series.
- Root filesystem: read-only with dm-verity, no shared secrets or default accounts, minimal content.
- Services: least privilege, no telnet or switchable debug, default-deny firewall, safe web handlers.
- Updates: signed, A/B, rollback-protected; score each layer and recommend fixes lowest first.
