---
title: flashrom
definition: An open-source command-line tool that identifies, reads, writes and verifies flash chips through many kinds of programmer.
status: draft
related:
- lesson:wired-interfaces/spi-flash
- term:flash-programmer
- term:spi-flash
---
`flashrom -p ch341a_spi -r dump.bin` reads a chip through a CH341A programmer. Read twice and compare the files' SHA-256 hashes before trusting a dump.
