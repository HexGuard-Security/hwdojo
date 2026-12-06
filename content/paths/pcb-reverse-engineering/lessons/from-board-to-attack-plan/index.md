---
title: From board to attack plan
summary: Turning your notes into a block diagram, ranking the places to attack, and planning the least destructive way in.
minutes: 7
status: draft
---
## Draw the block diagram

You now have photos, a list of the parts that matter and a set of traced connections. Turn them into a **block diagram**: one box per important part, lines for the buses between them, and the external connections at the edges. For a typical connected device:

```
             ┌───────────┐ SPI  ┌───────────┐
 USB ── UART ┤ Processor ├──────┤ SPI flash │
 bridge      │   (U1)    │      └───────────┘
             │           │ I2C  ┌───────────┐
 Debug pads ─┤           ├──────┤  EEPROM   │
 (TP1–TP5)   └─────┬─────┘      └───────────┘
                   │ SDIO
             ┌─────┴─────┐
             │ Wi-Fi mod │
             └───────────┘
```

It doesn't need to be a schematic. It needs to show where data lives and which paths reach it.

## Rank the ways in

For each part and connection, ask what it would give you and what it would cost. A rough order that suits most devices, cheapest first:

1. **A serial console.** Watch the boot, perhaps interrupt the [bootloader](term:bootloader), perhaps get a shell. Non-destructive, a few wires.
2. **A debug port.** If it isn't locked, it gives memory, flash and control of the processor.
3. **External memory in circuit.** Clip onto the [SPI flash](term:spi-flash) or [EEPROM](term:eeprom) and read it, holding the processor in reset if needed.
4. **Sniffing the buses.** A [logic analyzer](term:logic-analyzer) on I2C or SPI shows keys, settings and commands in flight.
5. **Removing a chip.** [Chip-off](term:chip-off) reading of flash or eMMC, when it can't be read in place. Riskier and harder to undo.
6. **Physical attacks on the processor.** Glitching or side channels, for well-defended devices only.

Your notes change the order: a labelled, populated debug header jumps to the top; a BGA flash with no test points drops chip-off down the list.

## Plan to stay reversible

- **Read before you write.** Dump every memory before trying anything that changes it, and keep the dumps.
- **Know your voltages.** Check each interface's logic level before connecting anything.
- **Prefer clips to solder**, and solder to removal.
- **Buy two** if the device is cheap and you might break one.
- **Write it down**: which wires go where, what you tried, what happened. Your future self is the main reader.

## Recap

- A block diagram shows where data lives and which paths reach it.
- Rank the ways in by what they give and what they cost: console, debug, memory in circuit, sniffing, chip-off, physical attacks.
- Stay reversible: read first, check voltages, prefer clips, keep notes.
