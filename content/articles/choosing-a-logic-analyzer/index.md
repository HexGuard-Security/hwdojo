---
title: Choosing your first logic analyzer
summary: What a logic analyzer's specifications mean for hardware hacking, how much you need to spend, and the settings that make captures trustworthy.
status: draft
cover: ./cover.svg
coverAlt: Two digital traces, one sampled fast enough to show every edge and one sampled too slowly, where pulses are missed
related:
  - lesson:getting-started/logic-analyzers-and-adapters
  - term:logic-analyzer
  - term:baud-rate
  - term:i2c
  - term:spi
---
A [logic analyzer](term:logic-analyzer) is the tool that turns a mystery pad into a known signal. It records several digital lines at once and decodes what they carry: a [UART](term:uart) console, an [I2C](term:i2c) bus, an [SPI](term:spi) flash read. You don't need an expensive one to start. You do need to understand three numbers on its box, and a couple of settings that decide whether a capture can be trusted.

## The three numbers that matter

### Sample rate

The analyzer looks at each line at regular intervals and records whether it's high or low. The **sample rate** is how often: 24 MHz means 24 million looks per second, one every 41.7 nanoseconds.

Anything shorter than the gap between samples can be missed or mis-timed. A practical rule is to sample **at least four times faster** than the fastest signal you want to see, and ten times if you need accurate timing:

| Signal | Fastest edges | Comfortable sample rate |
| --- | --- | --- |
| UART at 115200 baud | One bit every 8.7 µs | 1 MHz and up |
| I2C at 400 kHz | Clock period 2.5 µs | 4 MHz and up |
| SPI flash at 10 MHz | Clock period 100 ns | 50–100 MHz |
| SPI flash at 50 MHz | Clock period 20 ns | 200 MHz and up |

Consoles and I2C are easy for almost anything. Fast SPI is where cheap analyzers run out. You can often slow the bus down, by reading the flash with your own programmer at a low clock instead of sniffing the device's own fast reads.

### Channels

Each **channel** records one line. UART needs one per direction, I2C two, SPI four. Eight channels cover nearly everything at this level, with room to watch a reset line or a chip select next to the data. Sixteen is a luxury until you work on parallel buses.

### Logic thresholds and voltage

The analyzer decides "high" or "low" by comparing each line to a **threshold**. A tool built for 5 V or 3.3 V signals may misread a 1.8 V board, seeing everything as low. Check:

- which [logic levels](term:logic-level) the analyzer supports, or whether its threshold is adjustable;
- its **maximum input voltage**, so you don't damage it on a 5 V board.

## Budget, mid-range, professional

**Budget (the price of a takeaway meal).** The common 8-channel, 24 MHz USB analyzers, usually based on a Cypress FX2 chip and sold under many names, work with the open-source **sigrok** project and its **PulseView** interface. They are genuinely enough for consoles, I2C and slow SPI, which is most of a beginner's work. Their weaknesses: no adjustable threshold, little input protection, and an unsteady sample rate at the top of their range when the USB connection is busy.

**Mid-range.** Analyzers in the 100–500 MHz class add adjustable thresholds, better input protection and deeper buffers. They make fast SPI and accurate timing practical, and they're the natural upgrade once you hit the budget tool's limits.

**Professional.** Commercial analyzers with polished software, analog channels and very deep memory are excellent and expensive. Buy one when your work needs it, not to start.

Whatever you buy, check that its software (or sigrok) has **protocol decoders** for UART, I2C and SPI. Decoding by eye is a fine exercise once, and miserable after that.

## Settings that make captures trustworthy

- **Ground first.** Connect the analyzer's ground to the board's ground before any channel. Without a shared ground the captures are nonsense, and you risk damage.
- **Sample fast enough.** Use the rule above. If a decoder shows framing errors or impossible values, try a higher sample rate before doubting the device.
- **Capture long enough.** Boot sequences take seconds. Set a capture length that covers the whole boot, then zoom in.
- **Use a trigger.** Start capturing on a falling edge of a chip-select or a UART line, so you don't have to time the power-on by hand.
- **Short leads.** Long flying leads pick up noise and ring on fast edges. Keep them short for SPI.

## What it won't do

A logic analyzer only shows highs and lows. It can't show you a line that sits at half a volt because of a missing pull-up, ringing on a long trace, or a power rail dipping. When a decoded capture looks impossible, that is the moment for a [multimeter](term:multimeter), or an oscilloscope if you have one.

## Start small

If you're deciding today: an inexpensive 8-channel analyzer with sigrok support is the right first buy. Learn to find a console's transmit line, measure its [baud rate](term:baud-rate) and decode an I2C read. The [Logic analyzers and serial adapters](lesson:getting-started/logic-analyzers-and-adapters) Lesson walks through all three, and the Bench lets you practise on emulated boards before you plug into a real one.
