---
title: Voltage, current and resistance
summary: The three quantities behind every circuit, Ohm's law and power, series and parallel resistors, the voltage divider you'll find on every board, and how to measure each one without damaging anything.
minutes: 20
status: draft
---
## Why a hacker needs this

Every bench mistake that destroys a board comes back to one of three numbers. Connecting a 5 V serial adapter to a 3.3 V console is a voltage mistake. Powering a board through a flash chip's supply pin and browning out the programmer is a current mistake. Reading 0 Ω across a resistor that's really 10 kΩ, because you measured it in-circuit, is a resistance mistake.

This Lesson covers the few relationships you'll actually use: Ohm's law, power, series and parallel, and the voltage divider. Each comes with an example from a real board.

## The three quantities

| Quantity | Symbol | Unit | What it is | How you measure it |
| --- | --- | --- | --- | --- |
| **Voltage** | V (or U) | volt, V | The difference in electrical "pressure" between two points | Across a part, with the meter in parallel |
| **Current** | I | ampere, A | How much charge flows past a point each second | Through a wire, with the meter in series |
| **Resistance** | R | ohm, Ω | How strongly a part opposes current | Across a part, with the circuit unpowered |

The water analogy is good enough to start: voltage is pressure, current is flow, and resistance is how narrow the pipe is. It breaks down for capacitors, inductors and anything fast, but it gets you through DC circuits.

One point to take from it: **voltage is always between two points.** "This pin is at 3.3 V" means 3.3 V relative to ground. That's why every measurement, every tool and every adapter you connect needs a shared ground first.

### Prefixes you'll see

| Prefix | Symbol | Multiplier | Typical use |
| --- | --- | --- | --- |
| mega | M | 1,000,000 | 10 MΩ meter input impedance, MHz clocks |
| kilo | k | 1,000 | 4.7 kΩ pull-ups, 115.2 kbaud |
| milli | m | 0.001 | 20 mA LED current, 3 ms boot delay |
| micro | µ (or u) | 0.000001 | 100 µF capacitors, 10 µA sleep current |
| nano | n | 10⁻⁹ | 100 nF decoupling capacitors, 10 ns rise times |
| pico | p | 10⁻¹² | 22 pF crystal load capacitors |

On a schematic or a part, the prefix often replaces the decimal point: **4k7** means 4.7 kΩ, **2R2** means 2.2 Ω, **1M5** means 1.5 MΩ. This avoids a decimal point that gets lost when a drawing is copied or printed.

## Ohm's law

The current through a resistor is proportional to the voltage across it:

```text
V = I × R        I = V ÷ R        R = V ÷ I
```

Three worked examples, all from situations you'll meet on the bench.

**1. An LED on a GPIO pin.** A red LED drops about 2.0 V when lit. You want 5 mA from a 3.3 V pin. The resistor sees the rest of the voltage:

```text
R = (3.3 V − 2.0 V) ÷ 0.005 A = 260 Ω   → use the next standard value up, 270 Ω
```

**2. A pull-up resistor.** An I2C line has a 4.7 kΩ pull-up to 3.3 V. When a chip pulls the line low, the current through the resistor is:

```text
I = 3.3 V ÷ 4700 Ω ≈ 0.7 mA
```

That's small enough for any pin to sink, and it's why pull-ups are kilohms, not ohms.

**3. Measuring current with a shunt.** Many boards have a tiny resistor (0.1 Ω or less, marked R100 or R010) in series with a supply, so a chip can measure current. If you measure 25 mV across a 0.1 Ω shunt:

```text
I = 0.025 V ÷ 0.1 Ω = 0.25 A = 250 mA
```

You can use the same trick yourself: a known small resistor in series with a board's supply turns your voltmeter into an ammeter that never needs the circuit broken again.

## Power

A resistor (or a regulator, or a chip) turns electrical energy into heat. The power is:

```text
P = V × I        P = I² × R        P = V² ÷ R
```

Power matters because parts have limits. A surface-mount resistor's size sets how much it can safely dissipate:

| Package (imperial) | Size (mm) | Typical rating |
| --- | --- | --- |
| 0201 | 0.6 × 0.3 | 1/20 W (0.05 W) |
| 0402 | 1.0 × 0.5 | 1/16 W (0.063 W) |
| 0603 | 1.6 × 0.8 | 1/10 W (0.1 W) |
| 0805 | 2.0 × 1.25 | 1/8 W (0.125 W) |
| 1206 | 3.2 × 1.6 | 1/4 W (0.25 W) |
| 2512 | 6.3 × 3.2 | 1 W |

**Worked example: a hot regulator.** A linear regulator drops 5 V to 3.3 V for a board drawing 300 mA. Everything it drops becomes heat:

```text
P = (5.0 V − 3.3 V) × 0.3 A = 0.51 W
```

In a SOT-23 package, which can shed roughly 0.3 to 0.4 W, that regulator runs too hot and will shut down or fail. That's why higher-current rails use switching regulators, and why a regulator that's too hot to touch usually means something downstream is drawing more than it should, quite possibly something you connected.

## Series and parallel

| Arrangement | Total resistance | What's shared | Example |
| --- | --- | --- | --- |
| **Series** (one after another) | R = R1 + R2 + … | The same current flows through each | A 100 Ω series resistor on a data line, plus the pin's own resistance |
| **Parallel** (side by side) | 1/R = 1/R1 + 1/R2 + …; for two: R1 × R2 ÷ (R1 + R2) | The same voltage is across each | Two 4.7 kΩ pull-ups on one line make 2.35 kΩ |

Parallel resistors are why **you can't trust a resistance measurement made in-circuit.** The meter sees every path between its probes, not just the resistor you're touching. A 10 kΩ resistor sitting across a chip's input might read 3 kΩ or 0.4 kΩ depending on what else is connected. Lift one end, or measure a spare of the same part.

The parallel rule also explains a classic I2C problem: if three modules each bring their own 4.7 kΩ pull-ups, the line ends up with about 1.6 kΩ, and a weak chip may not be able to pull it low enough.

## The voltage divider

Two resistors in series between a voltage and ground make a lower voltage at their junction:

::figure[A voltage divider: two resistors in series split the input voltage in proportion to their values. Here 27 kΩ and 10 kΩ turn 12 V into about 3.24 V, safe for a 3.3 V ADC pin.]{src="./voltage-divider.svg" alt="A schematic. 12 V at the top feeds resistor R1, 27 kΩ, then a junction labelled Vout about 3.24 V going to an ADC pin, then resistor R2, 10 kΩ, to ground. A panel on the right shows Vout = Vin × R2 ÷ (R1 + R2) = 12 × 10k ÷ 37k = 3.24 V, and the current I = Vin ÷ (R1 + R2) ≈ 0.32 mA, fine for a signal but never a supply."}

```text
Vout = Vin × R2 ÷ (R1 + R2)
```

Dividers are everywhere on boards, and recognising one tells you what a circuit is for:

| Where you find it | What it does | What it tells you |
| --- | --- | --- |
| Between a battery or input and an ADC pin | Scales a high voltage down so the processor can measure it | That pin is an analog input; the ratio tells you the input range |
| From a regulator's output back to its FB pin | Sets the regulator's output: Vout = Vref × (1 + R1 ÷ R2) | You can work out the rail's voltage from the two resistors |
| On a boot-mode or board-ID pin | Puts a pin at a fraction of the supply | The processor reads it to pick a board variant or boot mode |
| On a 5 V signal going into a 3.3 V chip | A crude level shifter (more in the logic levels Lesson) | The designer knew the levels differed |

**Worked example: reading a regulator's feedback.** A buck regulator's datasheet gives Vref = 0.6 V. Its feedback resistors are 45.3 kΩ (top) and 10 kΩ (bottom):

```text
Vout = 0.6 V × (1 + 45.3 k ÷ 10 k) = 0.6 V × 5.53 ≈ 3.32 V
```

So that rail is 3.3 V, and you've confirmed it without powering the board.

### A divider is not a power supply

The divider's output only holds its voltage when almost no current is drawn from it. Connect something that draws current, and it acts like a third resistor in parallel with R2, pulling Vout down. Your multimeter is fine (its 10 MΩ input barely loads a 10 kΩ divider). A chip's supply pin is not: never power anything from a divider.

## Kirchhoff's two rules

Two rules let you reason about any circuit:

- **Current in equals current out.** At any junction, the currents arriving add up to the currents leaving. If a 3.3 V rail supplies 120 mA and the processor takes 80 mA, the other 40 mA is going somewhere else.
- **Voltages around a loop add up to zero.** In the LED example, 3.3 V from the pin is shared between the resistor (1.3 V) and the LED (2.0 V).

These are how you find the missing current when a board draws more than it should, and how you sanity-check every measurement.

## Signals that change

Digital signals switch between two voltages. Four numbers describe a repeating signal:

| Term | Meaning | Example |
| --- | --- | --- |
| **Period** (T) | Time for one full cycle | 1 µs |
| **Frequency** (f) | Cycles per second, f = 1 ÷ T | 1 MHz |
| **Duty cycle** | Fraction of the period the signal is high | 50% for a clock; varies for PWM |
| **Amplitude** | The voltage between low and high | 3.3 V |

A multimeter in DC volts shows the **average** of a switching signal, not its high level. A 3.3 V clock at 50% duty reads about 1.65 V; an idle UART TX line reads close to 3.3 V because it stays high between characters. That's why the multimeter can tell you a pin's idle level but you need a logic analyzer or oscilloscope to see what it's doing.

## Measuring safely

| Measuring | Meter setting | Probes go | Don't |
| --- | --- | --- | --- |
| Voltage | DC V (V⎓) | Black on ground, red on the point, circuit powered | Leave the red lead in the A or mA socket |
| Current | DC A or mA | Red lead in the A or mA socket; break the circuit and put the meter in series | Touch a current-mode meter across a supply: it's a short circuit |
| Resistance | Ω | Across the part, circuit **unpowered** | Measure a powered circuit, or trust an in-circuit reading |
| Continuity | Beep mode | Between two points, unpowered | Expect it to beep through a component |

The most common way to blow a meter fuse (or a board) is to measure voltage with the red lead still in the current socket. Make it a habit: lead back in V/Ω after every current measurement.

## Common mistakes

| Mistake | What happens | Fix |
| --- | --- | --- |
| No common ground between tool and board | Readings float or make no sense; data is garbage | Connect ground first, every time |
| 5 V tool on a 3.3 V or 1.8 V pin | The chip's input protection conducts, and the chip may be damaged | Measure the idle level first; set the tool to match |
| Measuring resistance in-circuit | Readings far lower than the part's value | Lift one leg, or measure an identical spare |
| Powering a board from a divider or a GPIO | The voltage collapses as soon as current is drawn | Use a regulator or a bench supply |
| Ignoring power in a resistor | A small resistor overheats and changes value or fails | Work out P = I² × R and check the package rating |

## Going further

- **Sparkfun's "Voltage, Current, Resistance, and Ohm's Law"** and **"Voltage Dividers"** tutorials are short and well illustrated.
- **The Art of Electronics** (Horowitz and Hill), chapter 1, is the classic reference when you want the full picture.
- Practise with a breadboard, a 9 V battery, a few resistors and your multimeter: predict each voltage with a divider formula, then measure it.

## Recap

- Voltage is measured between two points (across, in parallel); current through a point (in series); resistance on an unpowered part.
- Ohm's law (V = I × R) sizes LED resistors, explains pull-up currents and turns a small shunt resistor into a current meter.
- Power (P = V × I) is why small resistors and linear regulators overheat; check package ratings.
- Series resistances add; parallel ones combine to less than the smallest. Parallel paths make in-circuit resistance readings unreliable.
- A voltage divider scales a voltage by R2 ÷ (R1 + R2). It's how boards measure batteries and set regulator outputs, and it can't power anything.
- A multimeter shows the average of a switching signal, so use it for idle levels and supply rails, not for data.
