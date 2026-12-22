---
title: Where did six seconds go? Read the boot log
summary: A training board starts slowly after an update. Compare two short logs to find the delay and write a useful bug report.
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
The temperature display used to show a reading about four seconds after power came on. This morning, after a software update, it takes ten. Someone spots a warning near the top of the boot log and opens a ticket against the kernel.

Before assigning the ticket, look for the last event that happened on time.

## One clock for the whole boot

Here is a shortened, simulated [UART](term:uart) log from a Linux training board. A test fixture added the time at the left of each line, in seconds since it applied power. It uses the same clock throughout.

```
 0.28  U-Boot, training board B
 0.41  Warning: RTC battery low
 0.96  Starting kernel ...
 1.18  Linux version 6.6.0
 1.24  Kernel command line: console=ttyS0,115200 rootfstype=squashfs
 2.10  VFS: Mounted root (squashfs filesystem) readonly
 2.22  Run /sbin/init as init process
 2.68  display: starting
 2.91  sensor: waiting for first sample
 9.80  sensor: sample valid
 9.96  display: first reading drawn
```

The origin of those timestamps matters. The bootloader, kernel and display application could each have their own idea of time zero. A timestamp added by the fixture tells us when it received a message. Buffering can delay that message, so the log gives us a useful estimate of timing.

## Who wrote each line?

[U-Boot](term:u-boot) is the bootloader in this example. Its last message announces the handover to Linux. The Linux version line gives us a second, independent sign that the kernel has started running.

The next two messages are easy to confuse. The [kernel command line](https://www.kernel.org/doc/html/latest/admin-guide/kernel-parameters.html) tells us what Linux was asked to do. The `console` option requests a [serial console](https://docs.kernel.org/admin-guide/serial-console.html) at 115200 baud. The `rootfstype` option requests SquashFS for the root filesystem.

The later message from the virtual filesystem layer, labelled `VFS`, reports that the mount succeeded. A read-only mount is expected for [SquashFS](https://docs.kernel.org/filesystems/squashfs.html). That word “readonly” can look alarming if you're used to a writable desktop filesystem.

After Linux starts `init`, the application messages begin. The product team treats the first reading drawn on the display as the end of startup. That choice matters. The display process starts at 2.68 seconds, well before anyone sees a temperature.

## Put the previous release beside it

The team kept a log of the same board running the old release. Here are the matching events, in seconds from power on.

| Event | Previous | Current |
| --- | --- | --- |
| RTC battery warning | 0.41 | 0.41 |
| Root mounted | 2.09 | 2.10 |
| Waiting for sample | 2.90 | 2.91 |
| Sample valid | 3.80 | 9.80 |
| First reading drawn | 3.96 | 9.96 |

In the previous release, the time between waiting for a sample and receiving a valid one was `3.80 − 2.90 = 0.90` seconds. In the current release it is `9.80 − 2.91 = 6.89` seconds. That interval grew by **5.99 seconds**. Drawing the reading after the sample arrived took 0.16 seconds in both runs.

The battery warning appeared at the same time in both logs. It deserves a maintenance note. The clearest lead for the delay is the much longer wait for a valid sample.

## What goes in the ticket?

“On training board B, the first reading moved from 3.96 to 9.96 seconds after power on. The wait for a valid sensor sample increased by 5.99 seconds. Both measurements use the fixture clock. We have one run per release.”

That report gives the sensor and application teams a specific interval to examine. Either the sensor took longer to produce data or the software took longer to accept or report it. These logs cannot distinguish those possibilities.

For the next run, the team can record when the sensor first produces a value and when the display application accepts it. Repeating the comparison on the same board will also show whether the delay is consistent.

In the [UART console Lab](lab:uart-console), try marking each line by who printed it. Pick one line that announces an action and another that confirms its outcome. The gap between them is often the most useful part of the log.
