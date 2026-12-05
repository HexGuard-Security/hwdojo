---
title: Endianness
aka:
- byte order
- big-endian
- little-endian
definition: 'The order in which a processor stores the bytes of a multi-byte number: least significant first (little-endian) or most significant first (big-endian).'
status: draft
related:
- lesson:firmware-analysis/filesystems-and-extraction
- term:magic-bytes
---
It's why SquashFS's magic reads hsqs on some devices and sqsh on others. In the output of `file`, LSB means little-endian and MSB means big-endian.
