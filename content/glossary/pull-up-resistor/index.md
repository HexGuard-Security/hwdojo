---
title: Pull-up resistor
aka:
- pull-up
definition: A resistor that holds a signal line at the supply voltage whenever nothing actively pulls it low.
status: draft
related:
- lesson:wired-interfaces/i2c-and-eeproms
- term:open-drain
- term:i2c
---
Pull-ups are what make an idle I2C bus, or an unused UART receive line, read high. Two resistors from two traces up to the supply, near the processor, are a good hint of an I2C bus.
