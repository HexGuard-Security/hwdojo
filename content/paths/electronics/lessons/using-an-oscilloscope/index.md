---
title: Using an oscilloscope
summary: When an oscilloscope tells you what a logic analyzer can't, the specifications that matter, probes and grounding, the controls you'll use (timebase, volts per division, triggers), measuring a UART's baud rate and a supply rail's ripple, and the mains safety rule that protects you and the scope.
minutes: 25
status: draft
---
## Why a scope, if you have a logic analyzer

A logic analyzer turns each wire into ones and zeros. That's exactly what you want for decoding a protocol, and exactly what hides the problems: a line at 1.4 V, a slow edge, a glitch shorter than one sample, ringing, a supply that dips when the radio transmits. An **oscilloscope** shows the actual voltage over time.

| Question | Logic analyzer | Oscilloscope |
| --- | --- | --- |
| What bytes are on this UART, SPI or I2C bus? | Yes, with a decoder, over long captures | Some can decode, over short captures |
| What voltage is the line at: 1.8 V, 3.3 V or 5 V? | No | Yes |
| Is the line being driven by two chips at once? | No (it shows garbage) | Yes: a level in between |
| Are the edges clean, slow or ringing? | No | Yes |
| What does the supply rail do during boot? | No | Yes |
| What's happening on 16 lines at once? | Yes | Usually only 2–4 channels |
| How much power does the chip draw from moment to moment? | No | Yes, across a shunt resistor |

Most hardware hackers use both: the logic analyzer for protocols, the scope to check levels and investigate anything that "should work but doesn't."

## The specifications that matter

| Specification | What it means | Rule of thumb |
| --- | --- | --- |
| **Bandwidth** | The frequency at which the scope's response has dropped to 70% (−3 dB) | 3–5 × the highest frequency you care about. For a digital signal, the edges matter: rise time ≈ 0.35 ÷ bandwidth |
| **Sample rate** | How many times per second it measures (GS/s) | At least 4–5 × the bandwidth, per channel in use |
| **Memory depth** | How many samples one capture holds | Deeper memory keeps a high sample rate over longer captures: 1 Mpts at 1 GS/s is only 1 ms |
| **Channels** | Separate inputs | 2 is workable; 4 is comfortable |
| **Vertical resolution** | ADC bits | 8 bits is standard; 12 bits helps for small signals on big ones, such as ripple or power analysis |
| **Decoders and MSO channels** | Protocol decoding; extra digital inputs on a mixed-signal scope | Nice to have; your logic analyzer covers it |

A 100 MHz, 1 GS/s, 4-channel scope handles UART, I2C, SPI up to tens of MHz, supply rails and most debugging on IoT devices. 50 MHz is enough to start.

### Types of scope

| Type | Strengths | Limits |
| --- | --- | --- |
| **Bench digital storage oscilloscope (DSO)** | Real knobs, fast to use, good screens | Bench space; mains-earthed |
| **USB scope** | Small, cheap, big PC screen, easy to save captures | Fewer knobs; grounded through the PC's USB port |
| **Handheld scope or scope-meter** | Portable; some are battery-isolated | Usually lower bandwidth |
| **Mixed-signal scope (MSO)** | Analog channels plus 8–16 digital ones | Cost |

## Probes and grounding

A probe isn't just a wire: it's part of the measurement.

| Setting | Input loading | Bandwidth | Use for |
| --- | --- | --- | --- |
| **10×** | About 10 MΩ and 10–15 pF | Full probe bandwidth | Almost everything |
| **1×** | About 1 MΩ and 50–100 pF or more | Often only 6–10 MHz | Very small, slow signals |

Use **10×** by default, and tell the scope the probe is at 10× (in the channel menu) so the voltages read correctly. Two more habits:

- **Compensate the probe** when you first connect it: clip it to the scope's square-wave calibration output and adjust the small screw on the probe until the corners are square, neither rounded nor peaked.
- **Keep the ground lead short.** The usual 15 cm ground clip forms a loop that rings on fast edges, adding overshoot that isn't really on the board. For fast signals, use the spring ground tip that came with the probe, touching a ground point right next to the signal.

## The controls

| Control | What it does | Starting point |
| --- | --- | --- |
| **Volts per division** (vertical scale) | Height of each grid square | 1 V/div for 3.3 V logic |
| **Vertical position** | Moves the trace up or down | Put 0 V a division or two above the bottom |
| **Coupling** | **DC** shows the whole signal; **AC** removes the steady part to show small variations | DC, except for ripple |
| **Time per division** (timebase) | Width of each grid square | Depends on the signal; see below |
| **Trigger source, type and level** | When the scope starts a capture: for example, when CH1 falls through 1.6 V | Edge, on the channel you're probing, at half the logic level |
| **Trigger mode** | **Auto** draws even without a trigger; **Normal** only on a trigger; **Single** captures once and stops | Single, for one-off events like boot |
| **Measurements and cursors** | Automatic frequency, period, rise time, peak-to-peak; cursors to measure between two points | Cursors on the narrowest pulse |
| **Bandwidth limit** | Filters out high frequencies (often 20 MHz) | On, when measuring supply ripple |

The **trigger** is the control that makes a scope useful. Without it, a repeating signal smears across the screen; with it, every capture lines up on the same event. On digital lines, an **edge trigger** on the falling edge catches the start bit of a UART, the start of an SPI transfer (chip select falling), or an I2C start condition.

## Worked example: a UART's baud rate

You've found a pad that toggles at boot. You want its logic level and baud rate before connecting a serial adapter.

1. Probe the pad with the 10× probe, ground clip to the board's ground.
2. Set 1 V/div, DC coupling, and the trigger to **falling edge, about 1.6 V, Single**.
3. Power-cycle the board; the scope captures the first character.
4. Read the levels off the grid: high at 3.3 V, low at 0 V. That's a 3.3 V console.
5. Adjust the timebase to see a few bits, then put cursors on the **narrowest pulse**, which is one bit.

::figure[A 3.3 V UART sending 0x55 at 115,200 baud. The trigger catches the start bit's falling edge; cursors on one bit measure 8.68 µs. The overshoot on each rising edge comes from a long probe ground lead.]{src="./uart-on-a-scope.svg" alt="An oscilloscope screen at 1 V per division and 10 µs per division, with a 10× probe. The trace idles high at 3.3 V, falls for the start bit, then alternates 1 0 1 0 1 0 1 0 before the stop bit returns high: the byte 0x55. A trigger marker sits on the start bit's falling edge. Two dashed cursors span one bit, reading Δt = 8.68 µs, so 1 ÷ 8.68 µs ≈ 115,200 baud. Each rising edge shows a small overshoot and ringing, labelled as caused by a long ground lead."}

The baud rate is 1 ÷ bit time. Match it to the nearest standard rate:

| Baud | Bit time | Character (10 bits) |
| --- | --- | --- |
| 9,600 | 104.2 µs | 1.04 ms |
| 19,200 | 52.1 µs | 521 µs |
| 38,400 | 26.0 µs | 260 µs |
| 57,600 | 17.4 µs | 174 µs |
| 115,200 | 8.68 µs | 86.8 µs |
| 230,400 | 4.34 µs | 43.4 µs |
| 460,800 | 2.17 µs | 21.7 µs |
| 921,600 | 1.09 µs | 10.9 µs |
| 1,500,000 | 0.67 µs | 6.7 µs |

Sending 0x55 or 'U' is a common trick for exactly this reason: in a UART frame it alternates every bit, so every pulse is one bit wide. With other characters, look for the narrowest pulse; wider ones are several identical bits in a row.

## Worked example: a supply rail at boot

A board resets at random when its Wi-Fi connects. You suspect the 3.3 V rail.

1. Probe the 3.3 V rail at the processor's decoupling capacitor, with a short ground spring.
2. Set **DC coupling**, 500 mV/div, with 0 V near the bottom and the trace near the top of the screen; or use **AC coupling** at 50–100 mV/div to magnify the variation, with the **20 MHz bandwidth limit** on.
3. Set a **falling-edge trigger** a little below 3.3 V (say 3.1 V), **Single** mode, and a slow timebase (1–10 ms/div).
4. Reproduce the fault.

If the scope captures a dip to 2.8 V each time the radio transmits, the supply can't keep up: a weak regulator, a failing capacitor, or (on the bench) a thin USB cable or an underpowered supply. Many "flaky" boards are only flaky on a hacker's bench, powered through a long cable and a programmer.

The same setup, probing across a small **shunt resistor** in the supply instead, shows the current the chip draws from moment to moment: boot phases, radio bursts, flash writes. That's the starting point of power analysis, covered in [Side channels and faults](lesson:embedded-security/side-channels-and-faults).

## More things a scope finds quickly

| Task | Setup | What you see |
| --- | --- | --- |
| Find which pins on an unknown header are active | Auto trigger, 1 ms/div, probe each pin during boot | Activity on data lines, flat lines on supplies and ground |
| Check a crystal is running | 10× probe on the crystal's output pin, short ground | A sine wave at its frequency; a 1× probe may load it so much it stops |
| Spot contention | DC coupling on the data line | A level stuck between low and high |
| Check a 1.8 V vs 3.3 V signal | DC coupling, 500 mV/div | The high level directly |
| See a reset pulse | Single trigger on the reset pin's rising edge | How long reset is held, and whether it bounces |
| Measure I2C rise time | Rise-time measurement on SCL or SDA | Whether pull-ups are strong enough for the bus speed |

## The mains safety rule

A bench oscilloscope's ground clips are connected to **mains earth** through its power cord. So is a USB scope, through the laptop's charger or the PC it's plugged into.

If you clip a ground lead to a point that sits at mains potential (anything on the primary side of a non-isolated power supply, or a device with a mains-referenced "ground" such as some smart plugs and LED drivers), you connect mains to earth through the probe. That can vaporise the ground lead, destroy the scope, and injure you.

| Situation | Safe? |
| --- | --- |
| Board powered by a bench supply, battery or USB, with no mains connection | Yes |
| Low-voltage side of an isolated power supply (a phone charger's output) | Yes |
| Anything on the mains side, or in a non-isolated device | **No**: don't probe it with an earthed scope |
| Removing the scope's earth to "float" it | **Never**: it puts the whole scope case at the probed voltage |

Proper ways to measure mains-referenced circuits (differential probes, isolated-channel scopes) exist, but they're specialist tools. For hardware hacking, power the logic from a bench supply instead, with the mains section disconnected, as [Building a safe lab](lesson:getting-started/building-a-safe-lab) describes.

## Common mistakes

| Mistake | What you see | Fix |
| --- | --- | --- |
| Probe at 10×, channel set to 1× | Voltages read 10 times too small | Match the channel setting to the probe |
| Long ground lead on fast edges | Overshoot and ringing that aren't really there | Use the ground spring |
| No trigger, or the wrong source | A smeared, rolling trace | Edge trigger on the probed channel, at mid-level |
| AC coupling on a logic signal | Levels drift and shift | Use DC coupling for logic |
| Sample rate too low for the timebase | Edges look slow or aliased | Shorten the capture, or use fewer channels |
| Ground clip on a mains-referenced point | A bang | Never; power the board from a bench supply |

## Going further

- **Tektronix's "XYZs of Oscilloscopes"** is a free, thorough introduction.
- **EEVblog's** oscilloscope tutorials on YouTube cover triggers and probing hands-on.
- **Keysight's "Evaluating Oscilloscope Fundamentals"** explains bandwidth and sample rate.
- Practise on your own boards: measure the baud rate of a known console, then compare a capture made with the long ground clip and with the ground spring.

## Recap

- A scope shows real voltages over time: levels, edges, glitches, contention and supply behaviour that a logic analyzer hides.
- Choose bandwidth 3–5 × your signal frequency, a sample rate of 4–5 × bandwidth, and enough memory to keep it.
- Use 10× probes (and set the channel to 10×), compensate them, and keep ground leads short.
- The trigger makes captures line up; Single mode catches one-off events like boot.
- Baud rate = 1 ÷ the narrowest pulse; 8.68 µs is 115,200 baud.
- AC coupling with a bandwidth limit shows supply ripple; a shunt resistor shows current.
- An earthed scope's ground clip must never touch a mains-referenced point.
