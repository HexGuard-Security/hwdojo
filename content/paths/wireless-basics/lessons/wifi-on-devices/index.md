---
title: Wi-Fi on embedded devices
summary: How devices join Wi-Fi, where setup modes and stored credentials leak, and what to look for in a device's network services.
minutes: 8
status: draft
---
## Wi-Fi is mostly a door to the network

Wi-Fi encryption itself (WPA2 and WPA3) is strong when the password is. On embedded devices, the interesting problems are usually elsewhere: how the device gets onto the network in the first place, what it stores, and what it runs once it's there.

## How devices join a network

A device with no screen needs a way to learn your Wi-Fi name and password. Common methods:

- **Access point mode.** Out of the box, the device creates its own network. Your phone joins it and sends the home network's details.
- **Bluetooth setup.** The phone sends the details over BLE (next Lesson).
- **Broadcast tricks.** Some chips accept credentials encoded in the lengths of packets the phone sends, which a nearby listener can also decode.
- **WPS.** A button or PIN-based join; the PIN method has long-known weaknesses and is best left off.

What to look for in setup:

- An **open setup network** that anyone nearby can join.
- Credentials sent in **plain HTTP** during setup.
- A setup mode that can be **re-entered remotely**, or that stays on after setup.

## Credentials at rest

Once joined, the device stores the network name and password, often in plain text, in its [flash](term:spi-flash) or [EEPROM](term:eeprom). That's why a discarded or second-hand device can leak its previous owner's Wi-Fi password, and why a dump from the earlier Paths' techniques often contains it. Look for the network name as a string near the password.

## Wi-Fi modules and their own firmware

Many devices use a separate Wi-Fi module or chip with its own firmware, talking to the main processor over [UART](term:uart), [SPI](term:spi) or SDIO. Two consequences:

- **The link between them** may carry credentials and commands in plain text. A [logic analyzer](term:logic-analyzer) on the UART between processor and module can show the AT commands that set the password.
- **The module's own flash** can be dumped separately, and often has its own debug pins.

## Services on the network

Once on the network, look at what the device offers:

- Web interfaces, often with default or [hard-coded credentials](term:hardcoded-credentials).
- Telnet or SSH left on from development.
- Local APIs used by the phone app, sometimes with no authentication because "only the app knows about them".
- Update mechanisms that fetch firmware over plain HTTP or don't check signatures.

## Recap

- Wi-Fi encryption is rarely the weak point; setup, storage and services are.
- Check setup modes for open networks, plain-text credentials and ways to re-enter setup.
- Devices store Wi-Fi credentials, often in plain text, in flash or EEPROM.
- Separate Wi-Fi modules expose the link to the processor and their own firmware.
- Once on the network, look for web interfaces, debug services, unauthenticated APIs and unsigned updates.
