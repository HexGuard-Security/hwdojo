---
title: Wired interfaces
level: CHH
icon: connector
summary: Find a device's serial console and its debug port, then use them to log in, read its memory, and rewrite its flash.
status: published
modules:
  - slug: uart
    title: Serial consoles
    items:
      - lesson: uart-consoles
      - lab: uart-console
  - slug: i2c
    title: I2C and EEPROMs
    items:
      - lesson: i2c-and-eeproms
  - slug: spi
    title: SPI flash
    items:
      - lesson: spi-flash
  - slug: swd
    title: Debug ports
    items:
      - lesson: jtag-and-swd
      - lab: swd-dump
      - lab: swd-patch
  - slug: unknown-pins
    title: Putting it together
    items:
      - lesson: identifying-unknown-pins
---
Most devices keep two doors that engineers used in the factory: a serial console that prints the boot log, and a debug port that can stop the processor and read its memory. This Path shows you how to find both on a board and walk through them, along with the I2C bus that holds a device's settings and the SPI flash that holds its firmware. It ends with a method for identifying any unlabelled group of pads.

The serial console Lab is free. The two debug port Labs need a Pass. Every Lesson is open to everyone.
