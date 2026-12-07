---
title: Measuring with a multimeter
summary: Use a multimeter's voltage, continuity and resistance modes safely to find ground and power on a board and make a first guess at a header's pins.
minutes: 7
status: published
---
## The tool you will reach for first

A multimeter turns guesses into numbers. Before you connect anything to an unknown board, you measure it: which pad is ground, which carries power and at what voltage, and which one behaves like a signal. Get this right and the rest of the access phase goes smoothly. Get it wrong and you can feed the wrong voltage into a chip.

## Jacks, leads and modes

Most meters have three or four jacks:

::figure[A typical meter: the black lead lives in COM, the red lead in VΩ.]{src="./multimeter.svg" alt="A multimeter showing 3.29 V on its display, with a rotary selector below. Along the bottom are four jacks labelled 10A, mA, COM and VΩ. The black lead is plugged into COM and the red lead into VΩ."}

- **COM** takes the black lead, always.
- **VΩ** (often also marked with a diode symbol) takes the red lead for voltage, resistance, continuity and diode tests. This is where it lives almost all the time.
- **mA** and **10A** are for measuring current. In these jacks the meter is close to a short circuit.

:::warning
The most common way to damage a meter, or a board, is to leave the red lead in a current jack and then touch it across a power supply. Check the red lead's position every time you pick up the probes.
:::

The modes you will use, in order of frequency:

1. **DC voltage (V with a straight line).** For logic and power rails.
2. **Continuity (a sound-wave symbol).** Beeps when two points are connected with low resistance.
3. **Resistance (Ω).** Measures how much a path resists current.
4. **Diode test.** Shows the forward voltage of a diode or a semiconductor junction.

You will rarely need AC voltage or current for this work.

## Measuring voltage

Voltage is always measured **between two points**. On a board, one of those points is almost always ground. Clip the black lead to a known ground, then touch the red probe to the point you care about. The meter shows how far above ground that point sits.

Voltage is measured with the board **powered**, and the meter goes **across** the circuit, not in line with it. A good meter has a very high input resistance, typically around ten megohms, so it draws almost nothing and does not disturb the circuit.

What to expect on a modern board:

| Reading | Usual meaning |
| --- | --- |
| About 0 V | Ground, or a signal sitting low |
| About 1.8 V | A low-voltage logic rail or signal |
| About 3.3 V | The most common logic supply today |
| About 5 V | USB power or older logic |
| A value that wanders | A signal that is switching faster than the meter can show |

That last row is important. A meter updates a few times per second and shows an average. A data line that toggles rapidly does not show as ones and zeros. It shows as a reading that jumps around, often a little below the supply voltage.

## Continuity and resistance

Continuity and resistance are measured with the board **unpowered**. The meter pushes a small current of its own through the circuit. If the board is also powered, the readings are meaningless and you risk damaging the meter or the board.

Continuity mode is how you find ground. Touch one probe to something that is certainly ground and sweep the other across the pads you care about. Good ground references include:

- The large copper areas (ground pours) visible across most boards.
- The metal shield of a USB or Ethernet connector, which is often, though not always, tied to ground.
- The negative terminal of the battery connector or power input.
- A ground pin on a chip whose datasheet you have found.

A beep means the two points are connected. Confirm on a second ground reference before you trust it.

Resistance mode helps with less clear-cut questions. A pad with a few kilohms to the supply rail may have a pull-up resistor, which is common on data lines that idle high.

## Worked example: a four-pad header

You find four pads in a row near the edge of a router board, labelled J4. You measure twice: first unpowered in continuity mode with the black probe on a ground pour, then powered in DC volts with the black probe on the pad that beeped, watching while the device boots.

| Pad | Beeps to ground (unpowered) | DC volts while it boots (powered) |
| --- | --- | --- |
| 1 | No | 3.30 V, steady from power-on |
| 2 | No | Wanders between 2.9 and 3.3 V during boot, then 3.30 V |
| 3 | No | 3.28 V, steady |
| 4 | Yes | 0.00 V |

Reading the results:

- **Pad 4** is ground. Continuity confirmed it.
- **Pad 1** is steady at 3.3 V from the moment power arrives. It is most likely the supply pin. You will **not** connect anything to it.
- **Pad 2** flickers during boot. A serial transmit line idles high and drops low briefly for every bit it sends, so a busy line pulls the meter's average down a little. This is your best candidate for the device's **TX**.
- **Pad 3** sits high but steady. It may be the device's **RX**, held high by a pull-up while it waits for input. A steady pin could also be the supply on another rail, so check its resistance to pad 1 with the power off.

This is a strong first hypothesis, not a final answer. A logic analyzer, covered in [the next Lesson](lesson:getting-started/logic-analyzers-and-adapters), will confirm which pad carries data and at what speed. The meter also told you the logic level: pad 2 idling at 3.3 V means you need a 3.3 V serial adapter.

## Safety habits

- **Know what you are probing.** Stay on the low-voltage side of a board. Measuring mains needs a meter with the right safety category rating and training hwdojo does not cover.
- **Mind the probe tips.** A slipped probe can bridge two adjacent pins on a powered board and short them. Use probe clips or hooks on small pins, and keep one hand away from the board when you can.
- **Check the battery.** A weak meter battery can give wrong readings without warning.

## Choosing a multimeter

| Feature | Why it matters |
| --- | --- |
| Fast continuity beeper | Saves time when probing many pads |
| Auto-ranging | Fewer mistakes switching ranges |
| Diode test mode | Finding live pads and checking diodes |
| True RMS | Accurate AC readings (less important for low-voltage digital work) |
| Safety category (CAT II, CAT III) and fused current inputs | Protection if you ever measure mains; buy from a reputable brand |
| Fine probe tips or swappable tips | Reaching fine-pitch pins and small pads |

A mid-priced meter from a known brand is a better investment than a cheap one: it lasts, it's safer, and its readings are trustworthy.

## Recap

- Black lead in COM, red in VΩ for nearly everything. Check the red lead before every measurement.
- Measure voltage with the board powered, across a point and ground. Measure continuity and resistance with it unpowered.
- A rapidly switching data line shows as a wandering reading, often just below the supply voltage.
- Pin hypotheses for a header come from continuity to ground, steady supply voltages and lines that flicker during boot.
- Choose a meter with a fast beeper, diode mode, auto-ranging, a real safety rating and fine probe tips.
