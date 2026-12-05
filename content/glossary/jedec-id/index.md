---
title: JEDEC ID
aka:
- manufacturer ID
- RDID
definition: 'Three bytes a flash chip returns to command 0x9F: its manufacturer, memory type and capacity.'
status: draft
related:
- lesson:wired-interfaces/spi-flash
- term:spi-flash
- term:flashrom
---
0xEF is Winbond, 0xC2 Macronix and 0xC8 GigaDevice; the last byte is the capacity as a power of two, so 0x18 means 16 MiB. An ID of all FF or all 00 means nothing is answering.
