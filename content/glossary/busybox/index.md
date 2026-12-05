---
title: BusyBox
definition: A single small program that provides compact versions of hundreds of standard Unix commands on embedded Linux devices.
status: draft
related:
- lesson:firmware-analysis/filesystems-and-extraction
- lesson:firmware-analysis/reading-what-you-found
---
On a small device, `/bin/ls`, `/bin/sh` and many others are links to one BusyBox binary. Running `file` on it tells you the device's processor architecture, and its banner shows its version.
