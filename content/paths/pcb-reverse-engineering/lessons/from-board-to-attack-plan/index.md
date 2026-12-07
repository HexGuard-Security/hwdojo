---
title: From board to attack plan
summary: Turning your notes into a block diagram, deciding what you're trying to learn, ranking the ways in by value, cost and risk, and writing a short plan that keeps every step reversible.
minutes: 13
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

It doesn't need to be a schematic. It needs to show where data lives and which paths reach it. Mark on it:

- **Where firmware lives** (the flash, or inside the processor) and where settings and secrets probably live (EEPROM, a secure element, a config partition).
- **Every interface you found**, confirmed or suspected, with its logic level.
- **Other processors**: radio modules and co-processors often run their own firmware with their own debug ports.
- **What you couldn't identify**, so it stays on the list.

## Decide what you're trying to learn

A plan starts from a goal, not a part. Typical goals:

| Goal | What it usually needs |
| --- | --- |
| Get a copy of the firmware | Flash read, debug port dump, or the vendor's update file |
| Find credentials or keys on the device | Firmware and settings memory; sometimes RAM while running |
| Understand a protocol the device speaks | Bus sniffing, the companion app, the firmware |
| Test whether the device's protections hold | Console and debug lock status, secure boot, what's encrypted |
| Change the device's behaviour | Write access: flash, settings, or a debug port |

If this is part of an assessment, the goal comes from the scope and threat model in [Scoping and threat modelling](lesson:assessing-a-device/scoping-and-threat-modelling). On your own device, write one sentence: "I want to know whether the camera's cloud credentials can be read from the board."

## Rank the ways in

For each part and connection, ask what it would give you and what it would cost. A rough order that suits most devices, cheapest first:

1. **A serial console.** Watch the boot, perhaps interrupt the [bootloader](term:bootloader), perhaps get a shell. Non-destructive, a few wires.
2. **A debug port.** If it isn't locked, it gives memory, flash and control of the processor.
3. **External memory in circuit.** Clip onto the [SPI flash](term:spi-flash) or [EEPROM](term:eeprom) and read it, holding the processor in reset if needed.
4. **Sniffing the buses.** A [logic analyzer](term:logic-analyzer) on I2C or SPI shows keys, settings and commands in flight.
5. **Removing a chip.** [Chip-off](term:chip-off) reading of flash or eMMC, when it can't be read in place. Riskier and harder to undo.
6. **Physical attacks on the processor.** Glitching or side channels, for well-defended devices only.

Your notes change the order: a labelled, populated debug header jumps to the top; a BGA flash with no test points drops chip-off down the list.

For each candidate, a quick score keeps the decision honest:

| Way in | Gives | Effort | Risk to the device | Reversible? | Tools |
| --- | --- | --- | --- | --- | --- |
| UART console | Boot log; maybe a shell or bootloader prompt | Low | Very low | Yes | Serial adapter, multimeter |
| SWD or JTAG | Memory, flash, CPU control (if unlocked) | Low to medium | Low | Yes | Debug probe, OpenOCD |
| SPI flash in-circuit | Whole firmware image | Low | Low to medium (back-powering) | Yes | Programmer, SOIC clip |
| I2C EEPROM | Settings, serials, sometimes secrets | Low | Low | Yes | I2C adapter |
| Bus sniffing | Data in flight: keys, commands | Medium | Very low | Yes | Logic analyzer |
| Download mode (boot strap) | Flash read or write via the ROM | Low to medium | Low | Yes | USB or serial, vendor or open tools |
| Chip-off | Flash or eMMC contents | High | Medium to high | With rework skill | Hot air, adapters, reader |
| Fault injection, side channels | Bypassing protections | Very high | High | Often not | Specialist equipment |

## Write the plan down

A plan is half a page: the goal, the ways in you'll try in order, what each needs, and what you'll do depending on the result. For example:

```
Goal: can the camera's cloud credentials be read from the board?

1. UART (J3, 3.3 V, 115200): capture full boot log; note bootloader prompt and login.
   → if a shell: look for credentials in the filesystem and config partition. Done.
2. SPI flash U3 (W25Q64, 3.3 V): read in-circuit twice, SoC held in reset via SW1.
   → hashes match: unpack, search for credentials and the config partition.
   → hashes differ: lift U3, read off-board.
3. If credentials are encrypted in flash: look for the key in firmware, then
   consider SWD (TP10–TP13) to read RAM while the camera runs.
Not planned: chip-off of the SoC's BGA RAM; fault injection.
```

Branches matter: knowing in advance what you'll do if the console is locked or the flash reads inconsistently saves you from improvising with a soldering iron.

## Plan to stay reversible

- **Read before you write.** Dump every memory before trying anything that changes it, and keep the dumps.
- **Know your voltages.** Check each interface's logic level before connecting anything.
- **Prefer clips to solder**, and solder to removal.
- **Buy two** if the device is cheap and you might break one.
- **Write it down**: which wires go where, what you tried, what happened. Your future self is the main reader.
- **Stop at the plan's edge.** If the next step is destructive or wasn't planned, stop and decide deliberately, rather than drifting into it.
- **Stay inside your permission.** On someone else's device, the scope says what you may do; on your own, the law still applies to what you do with what you find (see [Legal and ethical hardware hacking](lesson:getting-started/legal-and-ethics)).

## Going further

- Write a plan before your next teardown, and compare it afterwards with what you actually did.
- Keep your plans: patterns repeat across products from the same vendor or built on the same chips.

## Recap

- A block diagram shows where data lives and which paths reach it.
- Rank the ways in by what they give and what they cost: console, debug, memory in circuit, sniffing, chip-off, physical attacks.
- Stay reversible: read first, check voltages, prefer clips, keep notes.
- Start from a goal; score each way in by what it gives, effort, risk and reversibility; write a half-page plan with branches, and stop at its edge.
