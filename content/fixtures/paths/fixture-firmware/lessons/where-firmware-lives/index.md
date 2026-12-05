---
title: Where firmware lives
summary: Fixture Lesson that uses every Markdown directive.
minutes: 8
status: published
---
Firmware usually sits in an external [SPI flash](term:fixture-spi-flash) chip or inside the microcontroller itself.

:::note
Always identify the chip before you connect anything to it.
:::

:::warning
Never probe a powered board with the probe's ground clip off.
:::

## Spotting the flash chip

Look for an 8-pin package near the main SoC. Press :kbd[Ctrl+F] in the datasheet to search for "SPI".

::figure[A typical 8-pin SPI flash pinout]{src="./soic8.svg" alt="An 8-pin chip outline with pins labelled CS, DO, WP, GND on the left and VCC, HOLD, CLK, DI on the right"}

::figure[A photo stand-in for a board]{src="./board.png" alt="A green rectangle standing in for a circuit board photo"}

```c
// Read the JEDEC ID: command 0x9F
uint8_t cmd = 0x9F;
spi_write(&cmd, 1);
spi_read(id, 3);
```

Next, read [the datasheet Lesson](lesson:fixture-firmware/reading-a-datasheet), or go back to [the Path](path:fixture-firmware).
