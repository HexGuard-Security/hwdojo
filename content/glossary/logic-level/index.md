---
title: Logic level
aka:
- I/O voltage
- VIO
definition: The voltage a chip uses for a digital 1, typically 3.3 V or 1.8 V on modern boards; tools must match it.
status: draft
related:
- lesson:wired-interfaces/uart-consoles
- lesson:wired-interfaces/spi-flash
- term:uart
---
Connecting a 3.3 V adapter to 1.8 V signals can damage the chip, and some cheap tools put 5 V on their data lines. Measure the idle level of a signal with a multimeter, and check the chip's datasheet, before connecting anything.
