---
title: "In-circuit or chip-off? Choosing how to read a flash chip"
summary: When a test clip is enough, when the chip has to come off the board, and how to tell a good dump from a bad one either way.
status: draft
cover: ./cover.svg
coverAlt: Two ways to read an 8-pin flash chip. Left, a test clip on the chip while it stays on the board. Right, the chip removed and seated in an adapter on its own.
related:
  - lesson:wired-interfaces/spi-flash
  - term:back-powering
  - term:chip-off
  - term:soic-clip
  - term:flashrom
---
You've found the [SPI flash](term:spi-flash) chip on a board and you want its contents. There are two ways to read it: **in-circuit**, with a test clip while the chip stays soldered down, or **chip-off**, by removing it and reading it on its own. Both work. Choosing well saves time, and saves boards.

## In-circuit: quick, but the board joins in

A [SOIC test clip](term:soic-clip) grips the chip's eight pins, and a [flash programmer](term:flash-programmer) does the rest. Nothing is desoldered, the device still works afterwards, and on a good day the whole read takes a minute.

The catch is that the chip isn't alone. To talk to it, the programmer powers its supply pin, and that pin is joined to the rest of the board. That's [back-powering](term:back-powering): the board gets power too, and very often the processor wakes up, tries to boot from the very chip you're reading, and drives the same SPI lines as your programmer. The result is a read that looks fine and is quietly wrong.

### Signs it's working

- The programmer identifies the chip correctly, with the right [JEDEC ID](term:jedec-id) and size.
- **Two reads give identical hashes.** This is the test that matters.
- The dump looks like firmware: text near the start, recognisable signatures, empty space as `FF`.

### Signs the board is interfering

- The chip is detected on one try and not the next.
- Two reads differ, often in scattered small patches.
- The board's LEDs light up, or it gets warm, while you read.
- The ID comes back as `00 00 00` or `FF FF FF`.

### Fixes, in order of effort

1. **Hold the processor in reset.** If the board has a reset button or a reset test pad, holding it down keeps the processor off the bus. Some people tie the reset line to ground with a clip lead for the duration.
2. **Power the board itself instead.** On some boards the processor's flash interface releases the bus after boot, or before it starts. Trying the read with the board powered from its own supply, and the programmer's power disconnected, sometimes works. Match ground and voltage carefully.
3. **Lift the supply pin.** Heating just the chip's VCC pin and lifting it off its pad cuts the board out of the circuit. It's a small soldering job, and a halfway step before taking the whole chip off.

## Chip-off: slower, cleaner

When in-circuit reading won't settle, take the chip off. With hot air, an 8-pin SOIC chip comes off in under a minute. Seat it in a SOIC adapter or socket and read it with nothing else on the bus. Chip-off reads are the most reliable you'll get.

The costs:

- **Risk.** Too much heat, or prying before the solder melts, can lift pads or damage the chip. Practise on a scrap board first.
- **Time.** Removing, reading and re-soldering takes longer than a clip.
- **Putting it back.** If you want the device to work again, the chip goes back on, aligned correctly, with no bridges between pins.

Larger packages, such as **WSON** (pads underneath, no legs) or BGA chips, can't be clipped at all. For those, chip-off, or a socketed adapter after removal, is the only option.

## Choosing

| Situation | Start with |
| --- | --- |
| A SOIC-8 chip and a board you can hold in reset | In-circuit |
| Reads that won't match twice after trying reset | Chip-off, or lift VCC |
| A WSON, BGA or other leadless package | Chip-off |
| A board you must not modify | In-circuit, with care |
| A board you'll sacrifice anyway | Chip-off: it's the cleanest read |

## Check every dump the same way

However you read it:

1. **Read twice, compare hashes.** `sha256sum dump1.bin dump2.bin` must print the same value twice.
2. **Check the size** against the chip: exactly 16 MiB for a 128 Mbit part.
3. **Look inside.** `strings -n 8 dump1.bin | head` should show a bootloader banner or other recognisable text, and a quick `binwalk dump1.bin` should find a kernel and a filesystem. A dump that is all `FF` or all `00` is a failed read, not an empty chip, until proven otherwise.
4. **Keep the original.** Work on copies, and note the chip, the method and the hash.

## And check the voltage

Before either method, read the chip's datasheet for its supply voltage. Many newer parts run at **1.8 V**, and a programmer set for 3.3 V, or one that leaks 5 V onto its data lines, can damage them. A low-cost 1.8 V adapter between the programmer and the clip is cheap insurance.

The [SPI and flash chips](lesson:wired-interfaces/spi-flash) Lesson covers the commands behind all of this, and the [flashrom](term:flashrom) entry has the read command.
