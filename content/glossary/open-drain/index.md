---
title: Open-drain
aka:
- open-collector
definition: An output that can only pull a line low or let go of it; a pull-up resistor brings the line back high.
status: draft
related:
- lesson:wired-interfaces/i2c-and-eeproms
- term:pull-up-resistor
- term:i2c
---
Because no chip ever drives an open-drain line high, several chips can share it without damaging each other. I2C uses open-drain signalling for both of its lines.
