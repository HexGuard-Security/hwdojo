---
title: Diodes and transistors
summary: The diodes you'll find on a board and what each protects, how to use the multimeter's diode mode to identify pins and test parts, and how transistors and MOSFETs let a processor switch power, relays and other chips.
minutes: 20
status: draft
---
## Two parts that do most of the switching

Diodes and transistors are the parts that make a circuit do things: block current one way, protect a pin from a static spark, switch a relay, cut power to a radio. They also explain several things that surprise people on the bench, like a board that lights up when you only connected a serial adapter, or a pin that reads 0.5 V in diode mode when nothing's powered.

## Diodes

A diode lets current flow one way, from **anode** to **cathode**, and blocks it the other. It doesn't conduct for free: a forward-biased diode drops a roughly fixed voltage.

| Kind | Forward drop | Where you see it | What it's for |
| --- | --- | --- | --- |
| **Silicon rectifier** | 0.6–1.0 V | Power inputs, mains supplies | Reverse-polarity protection, rectifying AC |
| **Schottky** | 0.2–0.45 V | Power inputs, OR-ing circuits, switching regulators | Low-loss protection; choosing between USB and battery power |
| **Zener** | Conducts in reverse above its rated voltage (3.3 V, 5.1 V …) | On signal or supply lines | Clamping a voltage to a maximum |
| **TVS** (transient voltage suppressor) | Conducts in reverse above its standoff voltage, very fast | Right next to connectors: USB, Ethernet, buttons, antennas | Absorbing static discharge (ESD) and surges |
| **LED** | Red ≈ 1.8–2.1 V; yellow ≈ 2.0–2.2 V; green 2.0–3.2 V; blue and white ≈ 2.8–3.4 V | Status lights | Light |

The **cathode** is marked with a line on the part and usually on the silkscreen. On an LED, the cathode is also the shorter leg, and the flat side of a round package.

### Diodes that matter to a hacker

- **ESD diodes on every chip pin.** Almost every chip input has small protection diodes from the pin to its supply and to ground. If you drive a pin higher than the chip's supply, current flows through the upper diode into the supply rail. That's **back-powering**: a 3.3 V serial adapter connected to an unpowered board can partly power the processor through its RX pin, which causes strange half-boots and can damage parts. The fix is to power the board first and connect signal lines after, or connect only ground and the board's TX until it's running.
- **Reverse-polarity diodes** at power inputs explain why a board's supply rail reads a few hundred millivolts below what you're feeding it.
- **TVS diode arrays** next to a USB or debug connector are a clue that the connector is meant to be used outside the case.
- **OR-ing diodes** let a board run from USB or battery, whichever is higher; they're also how a board can be powered from an unexpected connector.

## The multimeter's diode mode

Diode mode (the ⏵| symbol) pushes a small current through the probes and shows the voltage across them. It's not just for testing diodes:

| You probe | Red on | Black on | Typical reading | Meaning |
| --- | --- | --- | --- | --- |
| A diode | Anode | Cathode | 0.2–0.7 V | Conducts: good diode, in this direction |
| A diode | Cathode | Anode | OL (open) | Blocks: as expected |
| A diode | Either | Either | 0.00 V both ways | Shorted: faulty diode |
| A chip's I/O pin | Ground | The pin | 0.4–0.8 V | The pin's ESD diode to ground: it's a signal pin |
| A chip's supply pin | Ground | The pin | Low, often 0.2–0.5 V, or a value that drifts as capacitors charge | The pin is on a supply rail |
| A chip's ground pin | Ground | The pin | 0.00 V | It's ground |
| An unconnected pad | Ground | The pad | OL | It goes nowhere |

The middle rows are a powerful, unpowered way to sort an unknown header: ground reads 0, signal pins read a protection-diode drop, supply pins read low or drift, and dead pads read open. Readings vary by chip, so compare pins against each other rather than against fixed numbers. There's more on this in [Identifying unknown pins](lesson:wired-interfaces/identifying-unknown-pins).

## Transistors as switches

A processor's GPIO pin can supply a few milliamps at 3.3 V. That's enough for an LED but not for a relay, a motor, a buzzer or a radio module. A **transistor** lets that small signal switch a much larger current.

::figure[A low-side switch: a small current from a GPIO pin turns the transistor on, which completes the relay coil's path to ground. The flyback diode across the coil absorbs the voltage spike when it switches off.]{src="./low-side-switch.svg" alt="A schematic. A GPIO pin at 3.3 V supplying a few milliamps connects through a 1 kΩ resistor to the base of an NPN transistor (or an N-channel MOSFET's gate). The transistor's emitter goes to ground. Its collector connects to the bottom of a relay coil, whose top connects to +5 V. A flyback diode sits across the coil with its cathode to +5 V, to catch the voltage spike when the coil switches off."}

There are two families:

|  | Bipolar (BJT) | MOSFET |
| --- | --- | --- |
| Terminals | Base, collector, emitter | Gate, drain, source |
| Controlled by | **Current** into the base (a resistor of 1–10 kΩ limits it) | **Voltage** on the gate (almost no steady current) |
| On-state loss | About 0.1–0.3 V across it when saturated | A small resistance, Rds(on), from milliohms to ohms |
| Common small parts | MMBT3904 (NPN), MMBT3906 (PNP), BC847, BC857 | 2N7002, BSS138 (N-channel); AO3401, Si2301 (P-channel) |
| Typical package | SOT-23 (three pins) | SOT-23, SOT-23-6, DFN, larger for power |

Both come in two polarities, and the polarity decides where they sit:

| Arrangement | Part | Where it sits | Turns on when |
| --- | --- | --- | --- |
| **Low-side switch** | NPN or N-channel MOSFET | Between the load and ground | The GPIO goes **high** |
| **High-side switch** | PNP or P-channel MOSFET | Between the supply and the load | Its control pin is pulled **low** (relative to the supply) |
| **Load switch** | A dedicated chip or a P-MOSFET with a small driver | In a supply line | An enable pin goes high |

For MOSFETs, check the **gate threshold**: a "logic-level" MOSFET turns fully on with 3.3 V or less on its gate; an older one may need 10 V. A MOSFET that's only half on gets hot.

### Why the diode across the coil

A relay coil, a motor or a solenoid is an inductor. When the transistor switches it off, the inductor tries to keep its current flowing and produces a voltage spike of tens or hundreds of volts, enough to destroy the transistor. A **flyback diode** across the coil (cathode to the supply) gives that current a safe loop. If you see a diode across a relay or motor, that's why; if you're building a fixture that switches one, add it.

## Where transistors show up, and why you care

| On the board | What it does | What it means for you |
| --- | --- | --- |
| A small SOT-23 next to an LED or buzzer | Drives the indicator | A GPIO you can identify by watching the LED |
| A MOSFET or load-switch chip in the supply to a radio, modem or sensor | Powers the peripheral only when firmware wants it | The peripheral may be off when you probe it; a current spike shows when it powers on |
| Two transistors between a USB-serial chip's DTR and RTS and a processor's reset and boot pins | Auto-reset and boot-mode entry (common on ESP32 and ESP8266 boards) | A serial adapter can put the processor into its ROM bootloader |
| A transistor or MOSFET in a UART line | A level shifter or an isolation switch | The console may be switched off by firmware or a strap |
| A BSS138 MOSFET with a pull-up on each side | A bidirectional level shifter (often I2C) | The two sides run at different logic levels |

## Optocouplers and relays

When two circuits must not share a ground, such as a mains-powered section and the low-voltage logic, they're joined by an **optocoupler** (an LED and a light sensor in one package, usually a 4- or 6-pin DIP or SOP) or a **relay**. A row of optocouplers across a slot in the board marks an **isolation barrier**.

Treat everything on the far side of that barrier as mains-referenced. Never connect your bench ground to it. [Building a safe lab](lesson:getting-started/building-a-safe-lab) covers the rules.

## Testing transistors out of circuit

In diode mode, a transistor's junctions behave like two diodes:

| Part | Red on | Black on | Expect |
| --- | --- | --- | --- |
| NPN | Base | Emitter, then collector | About 0.6–0.7 V each |
| NPN | Emitter or collector | Base | OL |
| PNP | Emitter, then collector | Base | About 0.6–0.7 V each |
| N-MOSFET | Source | Drain | About 0.4–0.7 V (its built-in body diode) |

Readings other than these, or 0 V between any two pins, mean a damaged part. SOT-23 pinouts vary by part, so check the datasheet; marking codes such as **1AM** (MMBT3904) or **702** (2N7002) identify the tiny ones.

## Common mistakes

| Mistake | What happens | Fix |
| --- | --- | --- |
| Connecting a serial adapter's TX to an unpowered board | The board back-powers through its ESD diodes and half-boots | Power the board first; connect the board's TX and ground only, then RX |
| Driving a relay or motor straight from a GPIO | The pin can't supply the current, or is damaged by the coil's spike | Use a transistor and a flyback diode |
| A non-logic-level MOSFET on a 3.3 V GPIO | It's only partly on and overheats | Choose one rated for Vgs of 2.5 V or less |
| Forgetting a gate pull-down on a MOSFET | The load switches on randomly while the GPIO floats at boot | Add 10–100 kΩ from gate to source |
| Assuming a SOT-23's pinout | Wrong connections, a part that never switches | Look up the marking code and the datasheet |

## Going further

- **The Art of Electronics**, chapters 2 and 3, explains transistors properly.
- **Nexperia's** and **onsemi's** marking-code lists identify most small-signal SOT-23 parts.
- Try it: on a breadboard, switch an LED and a small 5 V relay from a microcontroller with a 2N7002 and a flyback diode, and watch the coil's spike on an oscilloscope with the diode removed (only briefly, and with a cheap transistor).

## Recap

- Diodes conduct one way with a forward drop: about 0.6–0.7 V for silicon, 0.2–0.45 V for Schottky, 1.8–3.4 V for LEDs. Zener and TVS diodes clamp voltages.
- ESD diodes on every chip pin are why signal lines can back-power an unpowered board: power the board first.
- Diode mode sorts unknown pins without power: ground reads 0, signal pins read a protection-diode drop, dead pads read open.
- Transistors let a GPIO switch large currents; NPN and N-MOSFETs switch the low side, PNP and P-MOSFETs the high side. Use logic-level MOSFETs at 3.3 V.
- A diode across a coil catches its flyback spike.
- Load switches, auto-reset transistors and optocoupler rows tell you what firmware controls and where an isolation barrier is.
