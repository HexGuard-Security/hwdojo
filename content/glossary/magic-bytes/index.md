---
title: Magic bytes
aka:
- file signature
- magic number
definition: A fixed byte sequence at the start of a file format that identifies it, such as hsqs for SquashFS or 1F 8B for gzip.
status: draft
related:
- lesson:firmware-analysis/inside-an-image
- term:binwalk
---
Tools such as `file` and binwalk recognise formats by their magic bytes. Short signatures also appear by chance inside random-looking data, so not every match is real.
