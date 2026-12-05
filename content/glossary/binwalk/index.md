---
title: binwalk
definition: An open-source tool that scans a firmware image for known signatures, maps its parts by offset, and can extract them.
status: draft
related:
- lesson:firmware-analysis/inside-an-image
- lesson:firmware-analysis/filesystems-and-extraction
- term:magic-bytes
- term:entropy
---
`binwalk image.bin` lists what it recognises, `binwalk -E` draws an entropy graph, and `binwalk -e` extracts. Extract untrusted images inside a virtual machine or container.
