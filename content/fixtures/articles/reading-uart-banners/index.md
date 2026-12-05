---
title: Reading UART boot banners
summary: What a board prints at power-on, and which lines tell you where its firmware lives.
status: published
cover: ./banner.svg
coverAlt: A serial console showing a bootloader banner and a kernel version line
author: Fixture Author
published: 2026-11-20
related:
  - lesson:fixture-firmware/where-firmware-lives
  - path:fixture-glitching
---
Fixture Article. A boot banner is the first thing a board says on its serial console, usually over [UART](term:fixture-uart).

## What to look for

The bootloader's name and version, the flash chip it found, and the address it loads from. See [where firmware lives](lesson:fixture-firmware/where-firmware-lives) for the next step.
