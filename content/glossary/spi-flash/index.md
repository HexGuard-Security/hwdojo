---
title: SPI flash
aka:
- SPI NOR flash
- serial flash
- W25Q
definition: An 8-pin flash memory chip, read over SPI, where most routers, cameras and smart devices keep their firmware.
status: draft
related:
- lesson:wired-interfaces/spi-flash
- term:jedec-id
- term:flashrom
- term:soic-clip
---
Common parts start with W25Q, MX25L or GD25Q, and the number is the size in megabits. Erased flash reads as 0xFF. A full read gives you the bootloader, the firmware and the device's own settings.
