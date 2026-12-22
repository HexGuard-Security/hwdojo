---
title: How to choose your first logic analyzer
summary: A 40 ns pulse can disappear between samples. Work out the speed, channel count and recording time your project needs.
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
Imagine a classroom pulse generator that sends one short pulse every millisecond. A [logic analyzer](term:logic-analyzer) takes 20 million samples per second, so you get 20,000 samples in each period. Plenty, surely?

The screen shows a flat line.

There’s a missing detail in the shopping list. Each pulse lasts just 40 nanoseconds. The gap between samples is 50 nanoseconds. If the timing lines up just wrong and stays that way, every pulse can fall in a gap.

## Put the samples on paper

Draw a line from 0 to 100 nanoseconds. Make it high from 5 ns to 45 ns and low everywhere else. That’s one pulse. Now put a dot on the line every time the analyzer checks the input.

| Sample rate | Gap between dots | Dots inside the pulse |
| --- | --- | --- |
| 20 MS/s | 50 ns | None |
| 50 MS/s | 20 ns | 20 and 40 ns |
| 100 MS/s | 10 ns | 10, 20, 30 and 40 ns |

MS/s means millions of samples per second. Divide 1,000 by the number of MS/s to get the gap in nanoseconds. The table assumes the first dot lands at zero and the input changes instantly.

Try moving the 20 MS/s dots ten nanoseconds to the right. You catch the pulse at 10 ns, then see a low at 60 ns. The waveform on screen might now show a 50 ns pulse. The generator hasn’t changed at all.

This is [asynchronous sampling](https://www.saleae.com/support/specifications-hardware/electrical-characteristics/what-is-asynchronous-sampling). The instrument checks the signal on its own schedule. For this exercise, four samples across the shortest pulse is a useful starting target. If you need to distinguish 40 ns from 43 ns, a 10 ns gap leaves too much uncertainty.

## Count the channels you’ll actually use

Say your training board has four outputs. You want to see a pulse, an enable signal, a clock and a status light changing together. Your shopping list now says **100 MS/s with four digital channels enabled**.

That last part can change what you buy. The [Saleae Logic 8 datasheet](https://downloads.saleae.com/specs/logic_8_data_sheet.pdf) lists eight channels and a maximum digital rate of 100 MS/s. The footnote on the electrical characteristics page puts that rate at up to three channels. With four active, the maximum falls to 50 MS/s. The two headline numbers describe different configurations.

For a slower project, do the same arithmetic again. A training board sending one bit every 10 microseconds gives you ten samples per bit at just 1 MS/s. If that’s all you plan to record, you may already have enough speed in a borrowed instrument.

## Check what the input can see

A digital input turns a voltage into a high or a low. Compare the board’s guaranteed high and low output levels with the analyzer’s input thresholds. Check the permitted operating voltage separately. Both should be documented for your setup before you connect anything.

Then look for a minimum pulse width or a digital bandwidth specification. An input circuit can miss a narrow pulse before the sampling stage ever sees it. A faster setting in software can’t recover that pulse.

If your question is why a signal takes so long to rise or how far it overshoots, you’ll want an oscilloscope or a suitable analog channel. The digital trace alone loses that detail.

## Find out how long you can record

Imagine an instrument with room for 10 million samples **per channel** at your chosen settings. At 100 MS/s that buys you a tenth of a second. If a button press starts the experiment and the pulse comes half a second later, a recording that starts at the button press will end too early.

An edge trigger on the pulse, with a little history saved before the trigger, can put the useful part in the middle of the recording. If you need the whole half second too, allow at least 50 million samples per channel at that rate, plus room for whatever happens next. Streaming and compressed recorders can have different limits. Check their recording time with signals as busy as yours.

## Make the shop demonstrate one capture

Ask to see a saved recording made with your channel count and rate. Try opening it on the computer you’ll use. Can you label the channels, place two timing cursors, zoom out to see the whole run and export the result? If you’ll read serial data, check that the software includes the decoder you need.

Keep this sentence in your notes and fill it in before comparing prices.

> I need to see pulses as short as `___` on `___` lines at once. The board uses `___` V logic. I need `___` seconds of history around `___`, with a sample interval of `___` or less.

That gives you a quick way to rule a model in or out, even when the product page puts its biggest numbers in very large type.
