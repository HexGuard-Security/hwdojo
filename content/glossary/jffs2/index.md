---
title: JFFS2
aka:
- Journalling Flash File System 2
definition: A writable, log-structured filesystem for NOR flash, used for settings and data that change while a device runs.
status: draft
related:
- lesson:firmware-analysis/filesystems-and-extraction
- term:squashfs
- term:spi-flash
---
On a chip dump, the JFFS2 area often holds the device's own configuration, including passwords its owner set. Because it's a log, older versions of changed files can remain in the raw data.
