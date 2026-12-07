---
title: Logic analyzers and serial adapters
summary: Capture a digital signal with a logic analyzer, work out a serial line's baud rate from it, and wire a USB-UART adapter at the right voltage.
minutes: 5
status: published
---
## From one number to a timeline

The multimeter gave you a hypothesis: one pad flickers during boot, so it is probably a transmit line. A logic analyzer lets you see that line properly. It records whether each input is high or low, many millions of times per second, and draws the result as a timeline. With the right software it then decodes the timeline into bytes you can read.

## How a logic analyzer works

::figure[A logic analyzer sits between the target and your computer, with its ground tied to the target's ground.]{src="./analyzer-wiring.svg" alt="Three boxes left to right. Target board pads TX, RX and GND are wired to the logic analyzer's CH0, CH1 and GND. The logic analyzer connects over USB to a computer running PulseView, which shows a timeline of highs and lows and decoders."}

Each channel compares its input against a **threshold voltage**. Above the threshold is a 1, below it a 0. The analyzer samples every channel at a fixed **sample rate** and streams the results to your computer.

Three settings matter:

- **Sample rate.** How often each channel is checked. It must be fast enough to catch the shortest pulse in the signal. A common rule of thumb is at least four samples per bit, and closer to ten when you want clean timing.
- **Capture length.** How long to record. Boot logs can take several seconds, so capture longer than you think you need.
- **Trigger.** A condition that starts the capture, such as the first falling edge on a channel. Triggers save you from scrolling through seconds of idle line to find the activity.

Inexpensive USB analyzers usually have eight channels and sample at a few tens of millions of samples per second. That is plenty for serial consoles, I²C and slower SPI. Many tolerate 5 V inputs, but check the specification before probing anything higher than 3.3 V.

**Always connect the analyzer's ground to the target's ground first.** Without a shared ground reference, the analyzer has no way to tell what high and low mean, and the capture will be garbage.

## Logic analyzer or oscilloscope?

A logic analyzer reduces each sample to a single bit, so it hides analog detail: how fast an edge rises, how much noise rides on the line, whether the high level is 3.3 V or 1.8 V. An oscilloscope shows exactly that detail, but usually on fewer channels and for shorter captures. For finding and decoding a debug port, the logic analyzer is the right tool. If the decoded data looks corrupted and you cannot explain why, the scope helps you find out.

## Reading a serial line

A serial port, or UART, sends each byte as a burst of bits with no separate clock wire. The line idles high. A byte starts with a **start bit** that pulls the line low, then usually eight data bits, least significant first, then a **stop bit** that returns the line high.

::figure[The letter A (0x41, binary 0100 0001) on a UART line, least significant bit first.]{src="./uart-frame.svg" alt="A waveform. The line idles high, drops low for the start bit, then carries data bits d0 to d7 with values 1, 0, 0, 0, 0, 0, 1, 0, then goes high for the stop bit and stays high at idle. A bracket under the start bit marks the width of one bit."}

Because there is no clock wire, both ends must agree on the speed in advance. That speed is the **baud rate**, the number of bits per second. Common values are 9600, 57600 and 115200.

## Working out the baud rate

If you do not know the speed, the capture tells you. Zoom in on the activity and find the **shortest** high or low pulse. That pulse is one bit. The baud rate is one divided by the bit time.

Worked example. You measure the narrowest pulse at 8.7 microseconds:

```text
baud = 1 / bit time
     = 1 / 0.0000087 s
     ≈ 115 000 bits per second  →  115200
```

Another capture shows a narrowest pulse of about 104 microseconds. One divided by 0.000104 is about 9600, another standard rate. Real measurements are never exact, so pick the nearest standard value.

Once you know the rate, add a UART decoder in PulseView with that speed. If the text that appears is readable, you have both the right pin and the right speed. If it is gibberish, re-check the rate before anything else.

## The USB-UART adapter

A logic analyzer only listens. To interact with a console you need a **USB-to-UART adapter**, a small board with a chip that turns USB into serial signals. Your computer sees it as a serial port, and you open it in a terminal program at the baud rate you found.

::figure[Wiring a USB-UART adapter: shared ground, data lines crossed, power left unconnected.]{src="./uart-wiring.svg" alt="An adapter with pins GND, TX, RX and VCC beside a target board with the same four pins. GND is wired straight to GND. The adapter's TX goes to the target's RX and the adapter's RX to the target's TX, so the two data wires cross. The VCC pins are marked not connected."}

Wiring follows three rules:

1. **Ground to ground,** always, and first.
2. **Cross the data lines.** The device's TX goes to the adapter's RX, and the adapter's TX goes to the device's RX. What one side transmits, the other must receive. If you only want to read the boot log, RX and ground are enough.
3. **Leave VCC unconnected** when the target has its own power. Two supplies tied together can fight each other and damage one of them.

**Match the voltage.** The adapter's signal level must match the target. Many adapters have a jumper or switch for 5 V or 3.3 V, and some support 1.8 V. Driving a 5 V signal into a 3.3 V pin can damage it, and a 3.3 V adapter may not reliably read a 1.8 V signal. The idle level you measured with the multimeter tells you which setting to use.

## Debug probes and flash programmers

Two other adapters follow the same pattern of ground first, matching voltage, and correct pinout:

- A **debug probe** speaks JTAG or SWD, the ports used to halt a processor and read its memory. You will use one on the Bench in later Labs.
- A **flash programmer** reads memory chips over SPI, either on or off the board. When you clip onto a chip in place, the programmer's power can also start up the rest of the board, which then fights for the chip. Later Lessons show how to deal with that.

## Choosing a logic analyzer

| Type | Channels | Sample rate | Notes |
| --- | --- | --- | --- |
| Low-cost USB analyzers (FX2-based clones) | 8 | Up to 24 MHz | Work with the free PulseView/sigrok; fine for UART, I2C and slow SPI; check input voltage limits |
| Mid-range open hardware (DSLogic and similar) | 16 | 100 MHz–1 GHz with buffer | Faster SPI and SD; adjustable thresholds |
| Commercial analyzers (Saleae and others) | 8–16 | Up to 500 MHz digital, plus analog | Polished software, analog channels, wide voltage range |
| Oscilloscope with digital channels | 2–4 analog + 8–16 digital | High | Shows signal quality as well as logic |

Sample at least 4 times (better 10 times) the fastest signal you want to decode.

## Protocol decoders you'll use

| Decoder | Needs | Settings to get right |
| --- | --- | --- |
| UART | One channel per direction | Baud rate, bits, parity, stop bits, idle level |
| I2C | SCL and SDA | Which channel is which; 7-bit or 8-bit address display |
| SPI | SCLK, MOSI, MISO, CS | Mode (clock polarity and phase), bit order, CS active low |
| 1-Wire, CAN, SWD, JTAG, USB low/full speed | As named | Each has its own options; PulseView ships decoders for all of these |

Decoders can be stacked: an SPI decoder feeding a SPI-flash decoder shows `Read Data at 0x050000` instead of raw bytes.

## Recap

- A logic analyzer samples digital levels over time. Set a sample rate of at least four times the bit rate, capture long enough, and always connect ground first.
- A UART line idles high, and each byte starts with a low start bit. The baud rate is one over the shortest bit time.
- Wire a USB-UART adapter ground to ground, TX to RX crossed over, and leave VCC disconnected on a powered target.
- Match the adapter's logic level to the target's measured idle voltage.
- Choose an analyzer by channels, sample rate and voltage range; sample 4–10 times faster than the signal.
- Decoders turn captures into protocol messages, and stack into higher-level decoders.
