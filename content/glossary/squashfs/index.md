---
title: SquashFS
definition: A compressed, read-only filesystem used for the root filesystem of most embedded Linux devices.
status: draft
related:
- lesson:firmware-analysis/filesystems-and-extraction
- term:magic-bytes
- term:jffs2
---
It starts with the magic `hsqs` and is unpacked with `unsquashfs -d out image.sqsh`. Some vendors modified its format; the patched tool sasquatch handles many of those.
