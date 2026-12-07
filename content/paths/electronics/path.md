---
title: Electronics for hardware hackers
level: CHH
icon: bolt
summary: "The electronics you need before you probe a board: Ohm's law and voltage dividers, reading component markings, diodes and transistors, logic levels and level shifting, datasheets, and the oscilloscope."
status: draft
modules:
  - slug: circuits
    title: Circuits and components
    items:
      - lesson: voltage-current-and-resistance
      - lesson: components-on-a-board
      - lesson: diodes-and-transistors
  - slug: signals
    title: Signals and chips
    items:
      - lesson: logic-levels-and-interfacing
      - lab: measure-before-you-connect
      - lesson: reading-a-datasheet
      - lesson: using-an-oscilloscope
---
You don't need an engineering degree to hack hardware, but you do need enough electronics to avoid frying a board, to read what a circuit is doing, and to understand why your tools behave the way they do. Most of the mistakes beginners make on the bench (a 5 V adapter on a 1.8 V console, a flash read that fails because the whole board powered up, a "dead" UART that was a missing pull-up) are electronics mistakes, not security ones.

This Path covers that ground in a practical order. It starts with voltage, current and resistance, and the handful of formulas you'll actually use. Then it shows how to read the parts on a board: resistor and capacitor codes, diodes, transistors. The second Module turns to digital signals: logic levels and how to connect chips that disagree about them, how to read a datasheet without getting lost, and how to use an oscilloscope when a logic analyzer isn't enough.

Take it after [Getting started](path:getting-started) and before [Wired interfaces](path:wired-interfaces). If you already design circuits, skim the Recaps and take the Checkpoints.
