---
title: How radios carry data
summary: Frequency, bandwidth, modulation and the bands devices use, and what a software-defined radio lets you see.
minutes: 9
status: draft
---
## A radio is a wire you can't see

A wired bus like [UART](term:uart) moves data by switching a voltage between high and low. A radio does the same job with an electromagnetic wave: it takes a steady **carrier** wave at some frequency and changes it in a pattern that encodes bits. The receiver, tuned to the same frequency, detects those changes and turns them back into bits.

## Frequency and bands

The **frequency** is how many times per second the carrier oscillates, measured in hertz. Devices use a handful of **bands** where low-power transmitters are allowed without a licence (the exact limits vary by region):

| Band | Common uses |
| --- | --- |
| 125 kHz and 13.56 MHz | RFID tags and cards, NFC |
| 315, 433 and 868–915 MHz (sub-GHz) | Remotes, doorbells, sensors, LoRa |
| 2.4 GHz | Wi-Fi, Bluetooth, Zigbee, many toys and peripherals |
| 5 and 6 GHz | Wi-Fi |

Lower frequencies travel further and through walls more easily; higher ones carry more data over shorter distances.

## Bandwidth and channels

A transmission occupies a range of frequencies around the carrier, its **bandwidth**. More data per second needs more bandwidth. Bands are divided into **channels**, and many protocols hop between channels (Bluetooth does, many times a second) to avoid interference.

## Modulation: how bits ride the carrier

The carrier can be changed in three basic ways:

- **Amplitude:** louder for a 1, quieter or off for a 0. On-off keying (OOK), the simplest form, is used by many cheap remotes.
- **Frequency:** slightly above the carrier for a 1, slightly below for a 0. Frequency-shift keying (FSK) is used by many sensors and by Bluetooth Low Energy.
- **Phase:** shifting the wave's timing. Combined with amplitude, it lets Wi-Fi pack many bits into each symbol.

Recognising the modulation is the first step in decoding an unknown signal, just as recognising UART versus [SPI](term:spi) is the first step on a wire.

## Software-defined radio

A **software-defined radio (SDR)** samples a slice of spectrum and hands the raw samples to your computer, where software does the demodulating. That makes one cheap receiver into a tool for many protocols:

- A **waterfall** display shows signals as they appear over time across a range of frequencies: you can watch a remote's burst appear at 433.92 MHz when you press the button.
- Demodulating that burst gives a pulse pattern you can read like a [logic analyzer](term:logic-analyzer) capture.
- Transmitting SDRs exist, and so do the rules about transmitting.

## What attackers look for

- **No encryption:** the data is readable by anyone in range.
- **No authentication:** the receiver accepts commands from anyone.
- **Replay:** a captured transmission that works when sent again, because nothing in it changes.
- **Weak pairing:** a key exchange that a listener can follow.
- **Debug and update features over the air** that were meant only for the factory.

## Recap

- Radios encode bits by changing a carrier's amplitude, frequency or phase.
- Devices use a few licence-free bands; lower frequencies reach further, higher ones carry more data.
- An SDR shows signals on a waterfall and lets software demodulate them.
- Look for missing encryption, missing authentication, replay, weak pairing and leftover factory features.
