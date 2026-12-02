---
title: Finding and talking to a UART console
summary: Find a device's debug serial console on its board, confirm its pins and speed, wire an adapter, and know what to try once it talks.
minutes: 7
status: published
---
## The door engineers leave open

Almost every embedded device has a serial console. Engineers use it to watch the board boot, read error messages and type commands while they bring up the hardware. It costs almost nothing to leave on the board, so it usually stays: sometimes on a labelled header, more often on a row of bare pads or test points that nobody fitted a connector to.

The console is a **UART**: two data lines, transmit (TX) and receive (RX), plus ground. You met its signalling in [Logic analyzers and serial adapters](lesson:getting-started/logic-analyzers-and-adapters). This Lesson is about finding one on a real board and getting the most out of it.

## What the console shows you

A device prints to its console from the first moments of boot. Each stage of the boot chain adds its own output, so reading the log tells you what the device is made of before you have typed anything.

::figure[The boot chain. Each stage prints to the same console, so its log is a map of the device.]{src="./boot-chain.svg" alt="Four boxes joined by arrows: Boot ROM (fixed in the chip, often silent), Bootloader (U-Boot or similar, prints 'Hit any key to stop autoboot'), Kernel or RTOS (starts drivers, prints a boot log of chips, memory and partitions), and Application (the product itself, shows a login prompt, shell or debug menu). A bar underneath says the console, UART TX, carries every stage's output, in order."}

From a typical log you learn:

- **The processor and memory**, often by part number, which tells you which datasheet to read next.
- **The bootloader and its version.** Many bootloaders pause for a key press before they start the system. Interrupting them can give you a prompt that reads and writes memory and flash.
- **The flash layout**: partition names, sizes and offsets, which you will want when you dump the firmware.
- **Software versions**, which you can compare with published vulnerabilities.
- **Mistakes**: debug messages, file paths, and sometimes passwords or keys printed by code that was never meant to ship.

## Finding the pads

Start with a good look at the board. Candidates for a console usually show some of these signs:

- **Three to five pads or holes in a row**, often 2.54 mm apart, near the edge of the board or close to the main processor.
- **Silkscreen labels** such as TX, RX, GND, VCC, or J-numbers on an unpopulated header. Labels help, but don't trust them blindly: TX might be named from the other side's point of view.
- **Traces** that run from the pads towards the processor rather than towards power parts.
- **The datasheet.** If you know the processor's part number, its datasheet lists which pins can be UART TX and RX. Following those pins out on the board often leads you straight to the pads.

## Confirming which pad is which

Measure before you connect anything. The method is the one from [Measuring with a multimeter](lesson:getting-started/measuring-with-a-multimeter):

1. **Ground first.** With the board unpowered, use continuity mode against a known ground. Exactly one pad should beep.
2. **Then voltages.** Power the board and measure each pad against ground while it boots. A steady supply voltage is probably VCC. A pad that wanders during boot and settles at the logic level is probably the device's TX.
3. **Confirm TX with a logic analyzer.** Clip its ground to the board's ground and a channel to each candidate, then capture while the device boots. The pad that toggles in bursts is TX.
4. **The pad left over is probably RX.** It often idles high, held up by a pull-up resistor, and shows no activity until you send something.

The idle voltage also tells you the logic level. Set your adapter to match it, usually 3.3 V and sometimes 1.8 V.

## Finding the baud rate

There is no clock line, so you need the speed before the text makes sense. Zoom into the capture and find the shortest pulse: that is one bit. The baud rate is one divided by the bit time, rounded to the nearest standard rate.

| Shortest pulse | Baud rate |
| --- | --- |
| About 104 µs | 9600 |
| About 17.4 µs | 57600 |
| About 8.7 µs | 115200 |

If you have no analyzer, you can also guess: connect the adapter and try the common rates in turn, starting with 115200. The right one turns garbage into readable text at once.

## Wiring the adapter

Wire it as you learned in the Getting started Path:

- **Ground to ground**, first.
- **The device's TX to the adapter's RX.** That is enough to read the log.
- **The adapter's TX to the device's RX** when you want to type.
- **Leave VCC unconnected** when the device has its own power.

Open the port in a terminal at the baud rate you found, with 8 data bits, no parity and 1 stop bit (8N1), unless the log suggests otherwise. Then reset the device: the most interesting output comes at boot.

## When it doesn't work

- **Garbage characters:** almost always the wrong baud rate. Check the capture again.
- **Nothing at all:** check ground, then check you are on TX and not RX. Swap the data wires if in doubt; a crossed pair does no harm at matching voltages.
- **You can read but not type:** the adapter's TX isn't reaching the device's RX, or the firmware ignores input. Some products disable console input in production builds, even though the output still runs.
- **Readable text that stops early:** the application may turn the console off once it starts. The bootloader stage may still be worth interrupting.

## Once you have a prompt

A console that asks for a login is not the end. Try what the device's documentation and default settings suggest: many products ship with the same default credentials on every unit, and they are often printed in manuals or public forums. Once in, look around:

- Run `help`, but don't trust it to be complete. Maintenance and factory commands are often left in the firmware and left out of the help text.
- Note anything you find, as you go, in your lab notebook.
- Remember the rules from [Legal and ethical ground rules](lesson:getting-started/legal-and-ethics): a console on your own device is yours to explore; a console on someone else's needs their written permission.

## Try it on the Bench

[Find and talk to a UART console](lab:uart-console) gives you a camera board with four unlabelled pads, a multimeter, a logic analyzer and a UART adapter. Find ground, find TX, measure the baud rate, read the boot log, log in, and find the command the help leaves out.

## Recap

- A debug UART is three pads: TX, RX and ground, often with VCC beside them.
- Find ground with continuity, spot TX by its activity during boot, and confirm it with a logic analyzer.
- The baud rate is one over the shortest bit time. Garbage text almost always means the wrong rate.
- The boot log maps the device. Default credentials and undocumented commands are common next steps.
