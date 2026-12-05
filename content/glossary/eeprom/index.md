---
title: EEPROM
aka:
- serial EEPROM
- 24C02
definition: A small non-volatile memory, often on I2C, that keeps settings, serial numbers and calibration across power cycles and updates.
status: draft
related:
- lesson:wired-interfaces/i2c-and-eeproms
- term:i2c
- term:spi-flash
---
24-series EEPROMs answer at I2C addresses 0x50–0x57 and hold from 128 bytes to a few hundred kilobytes. Writes go in pages, and the chip takes a few milliseconds to store each one. Always dump the whole chip before changing a byte.
