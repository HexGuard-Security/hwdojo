---
title: Tracing connections
summary: Following traces by eye, through vias and with a multimeter's continuity mode, to work out which pins connect to which.
minutes: 8
status: draft
---
## What you're trying to learn

Identifying a flash chip tells you what it is. Tracing tells you how it's used: which processor pins drive it, whether its write-protect pin is tied off, whether a test point on the far side of the board reaches its data line. You trace to answer specific questions, not to redraw the whole board.

## Tracing by eye

On the outer layers you can often follow a trace straight from pin to pin:

- Work from **high-resolution photos**, zoomed in, rather than squinting at the board.
- Put the photos of both sides **mirrored and overlaid** in an image editor: a via on the top lines up with the same via on the bottom, so you can follow a trace that changes sides.
- Traces disappear into vias and reappear elsewhere. Note each via you follow, so you don't lose your place.
- On boards with inner layers some connections are invisible. That's what the meter is for.

## Continuity testing

Your [multimeter](term:multimeter)'s [continuity](term:continuity) mode beeps when two points are connected. With the board **unpowered**:

1. Put one probe on the pin you care about, such as a flash chip's data pin.
2. Touch the other probe to candidates: a test pad, a header pin, a pin on the processor.
3. A beep means a direct connection. Silence means no direct path.

Some readings need care:

- **Through a resistor:** a series resistor of tens of ohms beeps on some meters and not others. Switch to resistance mode; a low value means a connection through a small resistor, which is common on data lines.
- **Ground and power:** every ground pin beeps to every other. Find a known ground (a connector shield, a large copper area, the negative side of the supply) and mark which pads are ground before anything else.
- **Pull-ups:** a resistance of a few kilohms to the supply rail on a line tells you it's a [pull-up](term:pull-up-resistor), typical of [I2C](term:i2c) lines and open-drain signals.

## Answering useful questions

- **Is this header connected to the processor's debug pins?** Look up the processor's pinout, then beep each header pin against SWDIO, SWCLK, TCK, TMS and so on.
- **Is the flash's write-protect pin tied to ground?** If so, the device can't write-protect it in software, but your writes still need the status register clear.
- **Does the flash share its pins with anything else?** If the processor is still connected, reading the flash in circuit may need the processor held in reset.
- **Where does this test pad go?** Beep it against nearby chip pins until you hit one, then look that pin up.

## Recap

- Trace to answer specific questions about how parts connect.
- Follow outer traces in mirrored, overlaid photos; note each via.
- Use continuity on an unpowered board; resistance mode tells you about series resistors and pull-ups.
- Mark ground first, then check debug headers, write-protect pins and shared lines.
