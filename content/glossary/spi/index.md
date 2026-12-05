---
title: SPI
aka:
- Serial Peripheral Interface
definition: A fast four-wire bus, clock, data out, data in and chip select, used for flash chips, displays and sensors.
status: draft
related:
- lesson:wired-interfaces/spi-flash
- term:chip-select
- term:spi-flash
---
SPI has no addresses and no acknowledgements: the controller picks a chip by pulling its chip-select line low, then clocks data in both directions at once. Signal names vary: MOSI is also COPI or DI, and MISO is CIPO or DO.
