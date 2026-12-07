---
title: The root filesystem and init
summary: Tour an embedded root filesystem, follow init from PID 1 through BusyBox inittab, rc scripts, OpenWrt procd or systemd to every service the device starts, and run a structured static review for credentials, keys, network services, web handlers, debug daemons and risky binaries.
minutes: 25
status: draft
---
## Where the device's behaviour lives

Once you've unpacked a root filesystem ([Filesystems and extraction](lesson:firmware-analysis/filesystems-and-extraction)), you have the device's whole userspace: every program, script and configuration file it runs. The fastest way to understand it isn't to open files at random but to follow **init**, the first process, through everything it starts. That gives you the list of services, the order they start in, the options they're given, and the conditions under which extra ones (debug daemons, factory tools) appear.

## A tour of the filesystem

| Path | Usually holds | Look for |
| --- | --- | --- |
| `/etc/inittab`, `/etc/init.d/`, `/etc/rc.d/` | Start-up configuration and scripts | Every service and its options |
| `/etc/passwd`, `/etc/shadow` | Accounts and password hashes | Accounts with shells; empty or weak hashes |
| `/etc/config/` | OpenWrt's UCI configuration | Default settings, remote management options |
| `/etc/*.pem`, `/etc/ssl/`, `/etc/ssh/`, vendor `cert` directories | Keys and certificates | Private keys shared by every unit |
| `/www/`, `/usr/www/`, `/var/www/` | The web interface | CGI handlers and scripts that call the shell |
| `/usr/sbin/`, `/usr/bin/`, `/opt/` | Vendor daemons | The device's own logic: worth reverse engineering |
| `/lib/modules/` | Kernel modules | Vendor drivers |
| `/usr/share/`, `/etc/` | Defaults, firmware blobs for radios | Default credentials, cloud endpoints |
| `/overlay`, `/data`, `/mnt/` mount points | Where the writable partition appears | What persists across reboots |

On most devices the root filesystem is read-only SquashFS, and a writable partition (JFFS2, UBIFS or ext4) is mounted over parts of it or at a data directory ([The boot chain](lesson:embedded-linux/the-boot-chain)). A dump of the flash gives you both; the writable part holds this unit's settings and secrets.

## Following init

::figure[The start-up order on a typical BusyBox-based device: init reads inittab, runs rcS, and rcS runs numbered scripts that mount filesystems, bring up the network and start each service.]{src="./init-order.svg" alt="A staircase of steps: /sbin/init (PID 1, BusyBox init); /etc/inittab (::sysinit:/etc/init.d/rcS); /etc/init.d/rcS (runs S?? scripts in order); S10mount (mount overlay, /tmp, /proc); S20network (interfaces, firewall); S50httpd (web interface); S90vendor (cloud agent, debug daemons), highlighted. A note says to read the scripts in this order: they show every service the device starts, with which options, and under which conditions."}

| Init system | Configuration | Start order | Found on |
| --- | --- | --- | --- |
| **BusyBox init** | `/etc/inittab`: lines like `::sysinit:/etc/init.d/rcS` and `ttyS0::respawn:/sbin/getty …` | Whatever rcS does, usually `S??*` scripts in numeric order | Small routers, cameras, many vendor SDKs |
| **SysV init** | `/etc/inittab` and runlevel directories `/etc/rcN.d/` | `S` scripts by number; `K` scripts stop services | Older and Debian-like systems |
| **procd** (OpenWrt) | `/etc/init.d/*` scripts with `START=` and `STOP=` numbers; symlinks in `/etc/rc.d/` | By the number | OpenWrt and its many derivatives |
| **systemd** | Unit files in `/lib/systemd/system/`, `/etc/systemd/system/` | Dependencies between units | Larger devices, Yocto-based products |

The `inittab` line that starts a shell or login on the serial console (`respawn:/sbin/getty` or `askfirst:/bin/sh`) tells you exactly what the console offers: a login prompt, or (on some devices) a shell with no login at all, which is a finding.

### Conditional services

Start-up scripts often start extra services only under some condition, and these are where assessments find the most interesting things:

```sh
#!/bin/sh
# /etc/init.d/S90vendor (excerpt, typical pattern)
/usr/sbin/cloudagent -c /etc/cloud.conf &
if [ "$(fw_printenv -n factory_mode 2>/dev/null)" = "1" ] || [ -f /data/.debug ]; then
    telnetd -l /bin/sh &          # factory debug shell
fi
```

A factory flag in the bootloader environment, a file on the writable partition, a GPIO read at boot, or a special USB stick can all turn on debug services. Finding these conditions in the scripts (and in vendor daemons that do the same in compiled code) tells you which settings an attacker would want to change, and which hardening the vendor needs.

## A static review checklist

| Area | How | Finding if |
| --- | --- | --- |
| **Accounts** | `/etc/passwd` and `/etc/shadow` | Accounts with login shells and no password, weak or default passwords, MD5 (`$1$`) hashes for real accounts |
| **Hardcoded credentials** | `grep -rni -e passw -e secret -e token -e apikey etc usr www` | Credentials in scripts, configs or binaries ([hardcoded credentials](term:hardcoded-credentials)) |
| **Keys and certificates** | `find . -name "*.pem" -o -name "*.key"`; `grep -rl "PRIVATE KEY"` | Private keys present in the image: the same on every unit |
| **Network services** | Init scripts plus binaries such as `telnetd`, `dropbear`, `lighttpd`, `uhttpd`, vendor daemons | Unneeded services, debug ports, management on all interfaces |
| **Web interface** | CGI scripts and handlers; look for calls to `system()`, `popen()` or shell scripts with request parameters | Input passed to a shell or file path without validation |
| **Debug features** | Conditional services, `telnetd`, `gdbserver`, test binaries | Debug services that a setting or file can switch on |
| **Privileges** | `find . -perm -4000`; which user each daemon runs as | Everything as root; unnecessary setuid binaries |
| **Binaries' hardening** | `checksec` on vendor binaries | No stack canaries, no NX, no PIE, no RELRO |
| **Software versions** | BusyBox, OpenSSL, dropbear, kernel version strings | Components with known vulnerabilities |
| **Update mechanism** | Update scripts and tools ([OTA updates](lesson:device-ecosystems/ota-updates)) | Unsigned images; downgrades allowed |

Automated tools such as **EMBA** and **firmwalker** run many of these checks and are useful for coverage, but they produce long lists. The init-order walk tells you which findings actually affect the running device.

### Running a binary to understand it

Sometimes reading a vendor daemon isn't enough. **QEMU user-mode emulation** can run a single MIPS or Arm binary from the extracted filesystem on your PC (`qemu-mipsel -L ./rootfs ./rootfs/usr/sbin/vendord --help`), and whole-system emulation is covered in [Emulating firmware](lesson:advanced-firmware-reverse-engineering/emulating-firmware). Use it to see help text, configuration parsing and error messages without touching a device.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Grepping the whole filesystem first | Thousands of hits, no priorities | Follow init first, then grep with context |
| Reviewing only the read-only image | Missing this unit's settings and keys | Extract the writable partition too |
| Ignoring conditional branches in scripts | Missing debug services | Read every `if` in start-up scripts |
| Assuming the web interface is the only service | Missing vendor daemons on other ports | List every program init starts |

## Going further

- **BusyBox documentation** (init and inittab), **OpenWrt's procd and UCI documentation**, **systemd.unit(5)**.
- **OWASP Firmware Security Testing Methodology (FSTM)**.
- **EMBA** and **firmwalker** on GitHub.

## Recap

- Follow init from PID 1: inittab and rc scripts (BusyBox or SysV), `/etc/init.d` with START numbers (procd), or units (systemd).
- The console line in inittab shows whether the serial port offers a login or a shell.
- Conditional start-up logic (factory flags, files, GPIOs) is where debug services hide.
- Review accounts, hardcoded credentials, keys, services, web handlers, debug features, privileges, binary hardening, versions and updates.
- Use automated tools for coverage and the init walk for priorities; QEMU user mode runs single binaries for a closer look.
