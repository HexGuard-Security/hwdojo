---
title: How hwdojo Labs work
summary: How the Bench, its Steps and hints, and your personal Flag work, and what to expect in the Blink and serial Lab that follows.
minutes: 6
status: published
---
## A bench in your browser

Every Lab on hwdojo puts you at the **Bench**: one target board, the Tools the Lab gives you, and a list of Steps beside it. You do not install anything. Everything runs in your browser, on a computer or a tablet in landscape.

What runs underneath matters most. The board is not an animation that plays when you click the right button. It runs **real firmware**, compiled for a real chip, inside an emulator of that chip. When the firmware sets a pin high, the LED lights. When it writes bytes to its serial port, those bytes leave the chip bit by bit, at the speed the firmware chose.

That has a useful consequence: the Bench behaves like hardware. Set the wrong baud rate on an adapter and you see garbage, just as you would on a real bench. Clip onto the wrong pad and you hear nothing. Mistakes fail the way they would in real life, which is exactly how you learn to avoid them.

## The layout

::figure[The Bench: Steps on the left, the board and its Console in the middle, the Inspector on the right.]{src="./bench.svg" alt="The Bench page. A bar across the top shows the breadcrumb Labs, Blink and serial, Bench, and a Reset Bench button. Below it are three columns. Left, Steps: step 1 Watch the LED is marked Met, step 2 Read the console is open with a Show Hint button, step 3 Find the Flag is next. Middle, the Board showing the emulated board, and under it the Console with a USB serial tab printing 'hello from hwdojo'. Right, the Inspector with Tools and readings such as 'LED L: blinking', and at the bottom a Flag field and a Submit Flag button."}

**Steps.** Each Lab is a short sequence of Steps. Every Step tells you what to do on the Bench and why it matters.

**Steps mark themselves met.** There is no button to tick a Step off. Each one has a Check that watches the Bench and marks the Step met when the real condition holds: the LED has really been seen on and off, the adapter is really wired correctly, the right bytes have really been read. Steps guide you, but they never gate the Flag: if you already know how to get it, go straight there.

**Hints.** Every Step has hints, revealed one at a time. The first nudges you, the last is close to the answer. Hints are free and nothing is recorded against you for using them.

**The board and the Console.** The middle shows the board, with its LEDs and the pads your Tools attach to. Below it, the Console has a tab for each serial port or Tool that prints output, such as the board's USB serial port, a UART adapter or a debug probe. A tab is marked when new lines arrive while you are looking at another one.

**The Inspector.** The right-hand side holds the Tools for the Lab: which pad each lead is on, settings such as the baud rate, and readings such as what the LED is doing. Everything there works from the keyboard, and a screen reader can follow the board's state from it.

**Reset Bench.** The Bench starts fresh on every visit, and you can reset it at any time. A reset clears wiring and console output; the Steps you have met stay met.

## Flags

Every Lab ends in a **Flag**: a secret in the form `hwdojo{…}`, hidden on the emulated device. It might be printed at boot, sitting in a memory dump, or shown only once you change how the device is configured. Finding it proves you reached the goal.

When you find it, paste it into the **Flag** field in the Inspector and choose **Submit Flag**. The Lab is then complete.

Two rules about Flags:

- **Your Flag is yours alone.** The firmware each Learner runs carries a Flag made for their Account, and it only ever completes the Lab for that Account. A Flag copied from someone else won't work for you.
- **Don't share Flags.** Posting a Flag, or a walkthrough that reveals one, spoils the Lab for others. Talking about techniques is welcome. Handing over answers is not.

This mirrors professional practice. In a real engagement, evidence of access, such as a dumped secret or a reached shell, is something you report to your client and nobody else.

## Free and Paid Labs, and your Progress

You need to be signed in to open the Bench, so hwdojo can save your Progress. **Free Labs**, like the one at the end of this Path, open for every signed-in Learner. **Paid Labs** open on the Bench while you hold a current Pass. Every Lab's description and every Lesson stay readable by everyone.

A Lesson is complete when you pass its Checkpoint, or, if it has none, when you mark it done. A Checkpoint passes when every answer is correct, and you can try as often as you like. A Lab is complete when you submit its Flag. A Path is complete when all its required Items are; optional ones, such as [Soldering basics](lesson:getting-started/soldering-basics), don't count against you.

## The next Lab: Blink and serial

[Blink and serial](lab:blink-serial) is the gentlest Lab on hwdojo, and it's free. Its goal is to show you that the board is really running code.

**The board.** An Arduino Uno. Its processor is an ATmega328P, a small 8-bit microcontroller, running firmware written in C and compiled with the standard AVR compiler.

**What the firmware does.** At boot it prints a short banner over its serial port. Then it toggles the board's built-in LED, labelled L and wired to digital pin 13 (port B, bit 5 inside the chip), twice a second, and prints `hello from hwdojo` each time. The serial port runs at 9600 baud with 8 data bits, no parity and 1 stop bit, written 9600 8N1.

**The Steps.**

1. **Watch the LED.** Watch the board until you have seen the LED both on and off.
2. **Read the serial console.** Open the USB serial tab in the Console and wait for a line to arrive.
3. **Find the Flag in the boot banner.** Devices often print more at boot than they should.

It is worth thinking about the numbers while you watch. At 9600 8N1, each character takes 10 bits on the wire: one start bit, eight data bits and one stop bit. That is about 960 characters per second. The message plus its line ending is 19 characters, so each line takes about 20 milliseconds to send, far quicker than the half-second pause between toggles.

In later Labs you will do the opposite: start with a device whose firmware you did not write, find its serial port, recover its baud rate, wire an adapter, and get a console. Everything in this Path has been building towards that.

## The Bench's tools

| Tool | Does | First used in |
| --- | --- | --- |
| Multimeter | Continuity, voltage, finding ground and supply | [Find and talk to a UART console](lab:uart-console) |
| Logic analyzer | Captures signals over time and decodes UART, I2C and SPI | Find and talk to a UART console |
| UART adapter | A serial terminal to the board's console | [Blink and serial](lab:blink-serial) |
| SWD probe | Halts the processor, reads and writes memory and flash (OpenOCD-style commands) | [Dump a locked device over SWD](lab:swd-dump) |
| SPI programmer | Reads and writes SPI flash chips on a test clip | Dump a router's SPI flash |
| I2C adapter | Scans, reads and writes I2C devices such as EEPROMs | Unlock a keypad through its settings EEPROM |
| CAN adapter | Linux-style `ip link`, `candump` and `cansend` on a CAN bus | Decode a sensor node's CAN bus |

## Labs by Path

| Path | Labs |
| --- | --- |
| Getting started | Blink and serial |
| Wired interfaces | UART console, I2C EEPROM, SPI flash dump, SWD dump, SWD patch |
| Firmware analysis | From flash dump to console login |
| Firmware reverse engineering | Reverse a door lock's PIN, Patch a door lock's PIN check |
| Advanced firmware RE | Find what the update fixed |
| Embedded security | Get past a door lock's secure boot |
| USB, Ethernet and CAN | Decode a sensor node's CAN bus |
| Physical access and the supply chain | Is this the firmware the vendor shipped? |
| Assessing a device | Assess a door keypad end to end |

Labs build on each other: the later ones assume you can find a console, read a flash chip and use a debug probe.

## Recap

- hwdojo Labs run real firmware in an emulator in your browser, so wiring and settings fail like real hardware.
- Each Step is marked met by its Check when the Bench reaches the right state. Hints are free, and Steps never gate the Flag.
- Flags look like `hwdojo{…}`, are made for your Account alone, and must never be shared.
- Blink and serial has three Steps: see the LED on and off, read the serial console, and find the Flag in the boot banner.
- The Bench has seven tools; each Path's Labs practise its skills, and later Labs assume the earlier ones.
