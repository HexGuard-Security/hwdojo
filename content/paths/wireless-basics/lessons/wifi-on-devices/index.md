---
title: Wi-Fi on embedded devices
summary: How devices join Wi-Fi, where setup modes and stored credentials leak, and what to look for in a device's network services.
minutes: 14
status: draft
---
## Wi-Fi is mostly a door to the network

Wi-Fi encryption itself (WPA2 and WPA3) is strong when the password is. On embedded devices, the interesting problems are usually elsewhere: how the device gets onto the network in the first place, what it stores, and what it runs once it's there.

## Security modes at a glance

| Mode | Status | Notes |
| --- | --- | --- |
| Open | No encryption | Anyone in range reads all traffic (unless the app layer uses TLS) |
| OWE ("Enhanced Open") | Encrypted, no password | Protects against passive listening on open networks |
| WEP | Broken | Recoverable in minutes; should never appear on a current product |
| WPA-PSK with TKIP | Deprecated | Weak; often left enabled for old clients |
| WPA2-PSK (AES-CCMP) | Common, sound | As strong as the passphrase; a captured handshake allows offline guessing of weak passphrases |
| WPA2-Enterprise | Strong | Per-user credentials via 802.1X; devices must check the server certificate |
| WPA3-SAE | Current | Resists offline guessing; transition modes that also allow WPA2 weaken it |

For a device, the useful questions are which modes it supports (a device that only supports WPA2 forces its owner's network to stay on WPA2) and whether it accepts downgrades.

### What anyone nearby can see

Without joining a network, a Wi-Fi adapter in **monitor mode** receives management frames from every device in range: network names, MAC addresses, signal strengths, and **probe requests**, in which devices ask for networks they've joined before. Devices that broadcast the names of every network they know leak where they've been. Modern phones randomise their MAC address for this reason; many IoT devices don't. Watching this is passive and, in most places, legal; capturing other people's traffic for analysis is not.

## How devices join a network

A device with no screen needs a way to learn your Wi-Fi name and password. Common methods:

- **Access point mode.** Out of the box, the device creates its own network. Your phone joins it and sends the home network's details.
- **Bluetooth setup.** The phone sends the details over BLE (next Lesson).
- **Broadcast tricks.** Some chips accept credentials encoded in the lengths of packets the phone sends, which a nearby listener can also decode.
- **WPS.** A button or PIN-based join; the PIN method has long-known weaknesses and is best left off.

The [Pairing and provisioning](lesson:smart-home-radios/pairing-and-provisioning) Lesson covers these methods in more depth. What to look for in setup:

- An **open setup network** that anyone nearby can join.
- Credentials sent in **plain HTTP** during setup.
- A setup mode that can be **re-entered remotely**, or that stays on after setup.

## Credentials at rest

Once joined, the device stores the network name and password, often in plain text, in its [flash](term:spi-flash) or [EEPROM](term:eeprom). That's why a discarded or second-hand device can leak its previous owner's Wi-Fi password, and why a dump from the earlier Paths' techniques often contains it. Look for the network name as a string near the password.

## Wi-Fi modules and their own firmware

Many devices use a separate Wi-Fi module or chip with its own firmware, talking to the main processor over [UART](term:uart), [SPI](term:spi) or SDIO. Two consequences:

- **The link between them** may carry credentials and commands in plain text. A [logic analyzer](term:logic-analyzer) on the UART between processor and module can show the AT commands that set the password. On your own device, a capture at boot might show:

  ```
  → AT+CWMODE=1
  ← OK
  → AT+CWJAP="HomeNet","correct-horse-battery"
  ← WIFI CONNECTED
  ← WIFI GOT IP
  → AT+CIPSTART="TCP","api.vendor-cloud.example",80
  ```

  The home network's password in plain text, and the device then opening a plain TCP connection to its cloud on port 80. Both are findings, and neither needed any radio work.
- **The module's own flash** can be dumped separately, and often has its own debug pins.

Common Wi-Fi chips and modules:

| Family | Typical form | Notes |
| --- | --- | --- |
| Espressif ESP8266, ESP32 | Module with its own flash, often the device's only processor | UART boot mode (GPIO0), well-documented flash layout and tools |
| Realtek RTL87xx (Ameba) | Module or SoC | Common in cheap plugs and cameras; UART console |
| Infineon/Cypress CYW43xxx | Wi-Fi/BT combo chip | Firmware loaded by the host at boot (look for it in the host's filesystem) |
| MediaTek MT76xx | Router and camera SoCs, USB adapters | Linux-based; see the earlier Paths |
| Beken BK72xx | Module | Found in many low-cost smart devices; community tools for reading and replacing firmware |
| AT-command modules (ESP-AT and others) | Module controlled by a separate microcontroller | The UART link between the two is the place to look |

## Services on the network

Once on the network, look at what the device offers:

- Web interfaces, often with default or [hard-coded credentials](term:hardcoded-credentials).
- Telnet or SSH left on from development.
- Local APIs used by the phone app, sometimes with no authentication because "only the app knows about them".
- Update mechanisms that fetch firmware over plain HTTP or don't check signatures.

The [Devices and their ecosystems](lesson:device-ecosystems/local-network-services) Path covers testing these on your own network.

## Tools

| Tool | Use |
| --- | --- |
| A USB Wi-Fi adapter that supports monitor mode | Passive capture of management frames |
| Wireshark | Reading captures, including decrypted traffic on your own network |
| Kismet, airodump-ng | Surveying networks and devices in range (passively) |
| A laptop running as an access point | Watching a device's traffic on a network you control (see [Watching a device phone home](article:watching-a-device-phone-home)) |
| Logic analyzer | The UART or SPI link between processor and Wi-Fi module |

## Going further

- Put your own device on a network you control and list every connection it makes during setup and normal use.
- Check whether a device you own still has its Wi-Fi password in flash after a factory reset.

## Recap

- Wi-Fi encryption is rarely the weak point; setup, storage and services are.
- Check setup modes for open networks, plain-text credentials and ways to re-enter setup.
- Devices store Wi-Fi credentials, often in plain text, in flash or EEPROM.
- Separate Wi-Fi modules expose the link to the processor and their own firmware.
- Once on the network, look for web interfaces, debug services, unauthenticated APIs and unsigned updates.
- WEP and TKIP are broken, WPA2-PSK depends on the passphrase, WPA3-SAE resists offline guessing.
- Probe requests and fixed MAC addresses leak information to anyone listening; AT commands on a module's UART often carry passwords in plain text.
