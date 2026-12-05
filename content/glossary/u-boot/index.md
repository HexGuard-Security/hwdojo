---
title: U-Boot
aka:
- Das U-Boot
definition: The most common open-source bootloader for embedded Linux devices.
status: draft
related:
- lesson:wired-interfaces/uart-consoles
- lesson:firmware-analysis/getting-the-image
- term:bootloader
---
U-Boot's 'Hit any key to stop autoboot' message is a classic sight on a console. Its prompt has commands to read flash (`sf read`, `nand read`) and dump memory (`md`). Kernels it loads often sit behind a 64-byte uImage header starting with 27 05 19 56.
