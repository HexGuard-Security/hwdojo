---
title: I2C
aka:
- I²C
- IIC
- TWI
- two-wire interface
definition: A shared two-wire bus, clock (SCL) and data (SDA), that a processor uses to talk to many small chips by address.
status: draft
related:
- lesson:wired-interfaces/i2c-and-eeproms
- term:eeprom
- term:open-drain
---
Each transaction starts with a START condition, a 7-bit address and a read/write bit, and each byte is acknowledged by its receiver. Common speeds are 100 kHz and 400 kHz, slow enough for any logic analyzer to decode.
