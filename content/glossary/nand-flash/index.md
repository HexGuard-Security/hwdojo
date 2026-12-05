---
title: NAND flash
aka:
- raw NAND
definition: High-capacity flash memory used in larger devices, read in pages, with bad blocks and error-correction data in its dumps.
status: draft
related:
- lesson:wired-interfaces/spi-flash
- lesson:firmware-analysis/filesystems-and-extraction
- term:ubi
---
NAND is cheaper per gigabyte than NOR but less reliable, so firmware on it is managed by layers such as UBI. A raw dump includes spare-area bytes that must be removed before filesystem tools can read it.
