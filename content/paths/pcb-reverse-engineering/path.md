---
title: PCB reverse engineering
level: CHH
icon: chip
summary: Read an unfamiliar circuit board, identify the parts that matter, trace how they connect, and decide where to attack.
status: draft
modules:
  - slug: first-look
    title: A first look at the board
    items:
      - lesson: reading-a-board
      - lesson: identifying-components
      - lesson: power-clocks-and-straps
  - slug: mapping-the-board
    title: Mapping the board
    items:
      - lesson: tracing-connections
      - lesson: drawing-a-schematic
      - lesson: finding-interfaces
      - lesson: from-board-to-attack-plan
---
Every hardware attack starts with a board you've never seen. Before you can clip onto a flash chip or wire up a debug port, you have to find them, and know which of the dozens of parts are worth your time.

This Path is that first hour with a new device. You'll read what's printed on the board, identify the chips from their markings and packages, work out its power, clocks and boot options, trace how parts connect with your eyes and a multimeter, draw the circuits that matter, recognise the interfaces left for the factory, and turn it all into a plan. You need the multimeter from [Setting up your bench](path:getting-started), good light, and ideally a magnifier.
