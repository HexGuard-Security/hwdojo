---
title: UBI
aka:
- UBIFS
- Unsorted Block Images
definition: A layer that manages raw NAND flash, holding named volumes, usually with UBIFS filesystems, while working around bad blocks.
status: draft
related:
- lesson:firmware-analysis/filesystems-and-extraction
- term:nand-flash
---
UBI images start with the magic `UBI#`. The ubi_reader tools list and extract their volumes and files.
