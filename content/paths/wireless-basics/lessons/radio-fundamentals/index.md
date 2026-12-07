---
title: How radios carry data
summary: Frequency, bandwidth, modulation and the bands devices use, and what a software-defined radio lets you see.
minutes: 16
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

The sub-GHz bands differ by region, which matters when you buy tools or identify a device:

| Region | Common sub-GHz bands |
| --- | --- |
| Europe | 433.05–434.79 MHz, 863–870 MHz (868 MHz) |
| North America | 315 MHz, 433.92 MHz (limited), 902–928 MHz (915 MHz) |
| India | 865–867 MHz, and 433 MHz for some uses |
| Japan | 315 MHz, 920 MHz |

A device's label, manual or certification filing usually states its frequency; an FCC ID search shows the exact test frequencies.

### Units you'll meet

| Unit | Means | Typical values |
| --- | --- | --- |
| Hz, kHz, MHz, GHz | Frequency | 433.92 MHz, 2.4 GHz |
| Wavelength λ = c / f | Length of one wave | 69 cm at 433 MHz, 12.5 cm at 2.4 GHz |
| dBm | Power relative to 1 mW, on a log scale | +20 dBm = 100 mW (Wi-Fi), 0 dBm = 1 mW (BLE), −90 dBm = a weak received signal |
| dBi | Antenna gain relative to an ideal isotropic antenna | 2 dBi for a small dipole |
| RSSI | Received signal strength, usually in dBm | −40 is strong; −90 is near the limit |

Every 3 dB is a doubling of power, every 10 dB a factor of ten. An antenna works best when its length matches the wavelength: a quarter-wave antenna for 433 MHz is about 17 cm, for 2.4 GHz about 3 cm, which is why the antenna trace on a Wi-Fi board is so short.

## Bandwidth and channels

A transmission occupies a range of frequencies around the carrier, its **bandwidth**. More data per second needs more bandwidth. Bands are divided into **channels**, and many protocols hop between channels (Bluetooth does, many times a second) to avoid interference.

## Modulation: how bits ride the carrier

The carrier can be changed in three basic ways:

- **Amplitude:** louder for a 1, quieter or off for a 0. On-off keying (OOK), the simplest form, is used by many cheap remotes.
- **Frequency:** slightly above the carrier for a 1, slightly below for a 0. Frequency-shift keying (FSK) is used by many sensors and by Bluetooth Low Energy.
- **Phase:** shifting the wave's timing. Combined with amplitude, it lets Wi-Fi pack many bits into each symbol.

::figure[The same bits, 1 0 1 1 0, carried three ways: by switching the carrier on and off, by shifting its frequency, and by flipping its phase.]{src="./modulation.svg" alt="Three waveforms under the bits 1, 0, 1, 1, 0. OOK/ASK: the carrier is present for 1s and absent for 0s. FSK: the carrier is faster for 1s and slower for 0s. PSK: the carrier keeps its frequency but its phase flips between 1s and 0s."}

| Modulation | Recognise it on a waterfall | Used by |
| --- | --- | --- |
| OOK / ASK | Bursts that appear and disappear at one frequency | Cheap remotes, doorbells, weather sensors |
| FSK / GFSK | Two close frequencies alternating | Sensors, Bluetooth Low Energy, many sub-GHz links |
| LoRa (chirp spread spectrum) | Diagonal sweeps across a wide channel | LoRa and LoRaWAN |
| PSK, QAM, OFDM | A wide, flat block of energy | Wi-Fi, LTE, digital TV |

Recognising the modulation is the first step in decoding an unknown signal, just as recognising UART versus [SPI](term:spi) is the first step on a wire.

## Software-defined radio

A **software-defined radio (SDR)** samples a slice of spectrum and hands the raw samples to your computer, where software does the demodulating. That makes one cheap receiver into a tool for many protocols:

- A **waterfall** display shows signals as they appear over time across a range of frequencies: you can watch a remote's burst appear at 433.92 MHz when you press the button.
- Demodulating that burst gives a pulse pattern you can read like a [logic analyzer](term:logic-analyzer) capture.
- Transmitting SDRs exist, and so do the rules about transmitting.

### How an SDR sees the world

An SDR mixes a slice of spectrum down to near zero frequency and samples it as pairs of numbers, **I and Q** (in-phase and quadrature), which together capture both the amplitude and the phase of the signal. Two settings matter most:

- **Centre frequency:** the middle of the slice you're looking at.
- **Sample rate:** how wide the slice is. At 2.4 million samples per second you see about 2.4 MHz of spectrum at once. A signal must fit inside it.

Recordings of I/Q samples can be replayed into analysis tools as many times as you like, so record once, analyse at leisure.

| Hardware | Receive | Transmit | Range | Notes |
| --- | --- | --- | --- | --- |
| RTL-SDR dongle | Yes | No | ~24 MHz–1.7 GHz | Very cheap; receive only; ideal for learning |
| Airspy, SDRplay | Yes | No | Wide | Better sensitivity, receive only |
| HackRF One | Yes | Yes (half duplex) | 1 MHz–6 GHz | Popular all-rounder |
| ADALM-Pluto, LimeSDR, USRP | Yes | Yes | Wide | Full-duplex options, higher cost |
| Purpose-built sub-GHz tools | Yes | Often | Specific bands | Convenient, limited |

| Software | Use |
| --- | --- |
| SDR++, GQRX, SDR# | Waterfall, tuning, recording |
| rtl_433 | Decodes hundreds of common sub-GHz sensor and remote protocols automatically |
| Universal Radio Hacker (URH) | Records, demodulates and analyses unknown signals into bits |
| inspectrum | Looks closely at a recording to measure symbol timing |
| GNU Radio | Builds custom signal processing chains |

A receive-only dongle and free software cover most of what you'll do while learning.

## A worked example

A wireless weather station's outdoor sensor says 433 MHz on its label. With an RTL-SDR and `rtl_433`:

```
$ rtl_433 -f 433.92M
time      : 2026-12-07 10:14:02
model     : Acurite-Tower    id : 12345
channel   : A                battery_ok : 1
temperature_C : 6.4          humidity : 81
```

`rtl_433` recognised the protocol and decoded it: a sensor ID, a channel, the reading. Nothing is encrypted or authenticated, which is normal for a weather sensor and fine for its purpose. The same lack of protection on a door sensor or an alarm would be a finding. Receiving it involved no transmitting at all.

## What attackers look for

- **No encryption:** the data is readable by anyone in range.
- **No authentication:** the receiver accepts commands from anyone.
- **Replay:** a captured transmission that works when sent again, because nothing in it changes.
- **Weak pairing:** a key exchange that a listener can follow.
- **Debug and update features over the air** that were meant only for the factory.

## Going further

- Buy a receive-only SDR dongle and watch the 433 MHz band near you: weather sensors, car key fobs and doorbells all show up, and listening is the right way to start.
- Read your country's radio regulations summary for licence-free bands before you ever transmit.

## Recap

- Radios encode bits by changing a carrier's amplitude, frequency or phase.
- Devices use a few licence-free bands; lower frequencies reach further, higher ones carry more data.
- An SDR shows signals on a waterfall and lets software demodulate them.
- Look for missing encryption, missing authentication, replay, weak pairing and leftover factory features.
- dBm measures power on a log scale; antenna size follows wavelength. Bands differ by region.
- An SDR samples I/Q around a centre frequency; the sample rate sets how much spectrum you see. A receive-only dongle and rtl_433 or URH cover most learning.
