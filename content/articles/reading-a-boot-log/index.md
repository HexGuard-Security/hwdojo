---
title: What a boot log tells you
summary: Read a device's serial console boot log line by line, and learn its processor, memory, flash layout and software before typing a single command.
status: draft
cover: ./cover.svg
coverAlt: A serial console showing a bootloader banner, a kernel version line and a table of flash partitions, with the flash chip, the kernel command line and the config partition highlighted
related:
  - lesson:wired-interfaces/uart-consoles
  - lab:uart-console
  - term:uart
  - term:u-boot
  - lesson:firmware-analysis/getting-the-image
---
The first time you get a [UART](term:uart) console working, the device greets you with a wall of text. It scrolls past in a second or two, and it's tempting to wait for the prompt at the end. Don't. That boot log is the best map of the device you'll get without opening its firmware, and every line was written by an engineer who expected nobody but themselves to read it.

Here is a typical log from a small Linux-based device, shortened, and what each part tells you.

## The bootloader banner

```
U-Boot 2016.11 (Mar 03 2021 - 10:12:47 +0800)

DRAM:  64 MiB
SF: Detected w25q128 with page size 256 Bytes, erase size 64 KiB, total 16 MiB
Hit any key to stop autoboot:  1
```

Four lines, four facts:

- **The bootloader and its version.** [U-Boot](term:u-boot) is the most common one, and a version from years before the product shipped is normal.
- **The RAM size.** 64 MiB tells you this is a small Linux system rather than a microcontroller.
- **The flash chip.** "SF: Detected w25q128" names an [SPI flash](term:spi-flash) chip of 16 MiB. You now know which chip to look for on the board, and how big a full dump should be.
- **An autoboot countdown.** "Hit any key" means the bootloader will stop and give you its own prompt if you press a key in time. A prompt at this stage can usually read memory and flash, which is a way to get the firmware without touching the chip. If the countdown is 0, try pressing a key repeatedly as you power on anyway; some builds still listen.

## The kernel's first words

```
Starting kernel ...

Linux version 4.9.84 (builder@buildhost) (gcc version 6.3.0) #1 PREEMPT Tue Mar 2 18:40:11 CST 2021
CPU: ARMv7 Processor [410fc075] revision 5 (ARMv7), cr=10c5387d
Machine model: Vendor IPC Board
Kernel command line: console=ttyS0,115200 root=/dev/mtdblock2 rootfstype=squashfs init=/linuxrc
```

- **The kernel version and build date.** Compare the version with what's current: an old kernel is one more thing worth checking against public vulnerability databases, as a lead rather than a conclusion.
- **The processor.** ARMv7 here. You'll need it later, when you look at the device's programs.
- **The kernel command line** is the richest line in the log. It names the **console** (ttyS0 at 115200 baud, which you already found), the **root filesystem** (MTD partition 2, the third one, counting from 0; SquashFS) and the **first program** to run (`/linuxrc`). It tells you exactly where in flash the files live.

## The partition table

```
Creating 5 MTD partitions on "spi0.0":
0x000000000000-0x000000050000 : "boot"
0x000000050000-0x000000250000 : "kernel"
0x000000250000-0x000000c50000 : "rootfs"
0x000000c50000-0x000000f50000 : "app"
0x000000f50000-0x000001000000 : "config"
```

This is a gift. It gives you each partition's name, start and end, so when you have a dump you can cut it into pieces without guessing. It also tells you what's worth reading first: a partition called **config** is where the device keeps its own settings, and often the passwords its owner set.

## The services starting

```
Mounting root filesystem...
Starting syslogd: OK
Starting telnetd: OK
Starting httpd on port 80: OK
Starting ipc_main...
```

Every "Starting" line is a program that runs on the device. **telnetd** means a remote shell is listening on the network. **httpd** is the web interface. **ipc_main** is not a standard tool, so it's probably the vendor's own application, and the most interesting program on the device. When you get the firmware, these are the names to look for in its start-up scripts.

## The end of the log

```
Please press Enter to activate this console.
```

or

```
(none) login:
```

A message asking you to press Enter often means a shell with no password at all. A login prompt means you need credentials: try the defaults from the product's manual, and note the prompt for later, when you can look for the password hash in the firmware.

## Debug noise is a feature

Between those parts you'll see lines that look like noise: driver messages, warnings, a stack trace from something that failed. Read them anyway. Developers print what they need to debug, and occasionally that includes file paths, internal host names, Wi-Fi credentials being applied, or a key being loaded. A log saved to a file and searched later is far easier to read than one scrolling past, so capture it with your terminal's logging option every time.

## Make it a habit

Before you type anything into a new console:

1. Save the whole boot log to a file.
2. Note the bootloader, RAM, flash chip and size.
3. Copy the kernel command line and the partition table into your notes.
4. List the services that start, and mark the ones you don't recognise.

Ten minutes with the log saves hours later. If you haven't tried it yet, the [UART console Lab](lab:uart-console) lets you find a console on a board and read its boot log on the Bench.
