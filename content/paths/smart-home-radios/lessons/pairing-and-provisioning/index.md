---
title: Pairing and provisioning
summary: How a new device gets onto a network and gets its keys, the common provisioning methods (soft AP, BLE, QR codes, factory keys), and what to test at each step.
minutes: 9
status: draft
---
## The first few minutes

A smart device leaves the factory knowing nothing about your home: not your Wi-Fi password, not your account, not which hub it belongs to. **Provisioning** is how it learns: the user's phone app (or a hub) hands it network credentials, links it to an account, and often gives it keys or certificates for the cloud.

It happens once, under time pressure, on a device with no screen. It's also the moment the device is most trusting, so it's where many attacks aim.

## Common methods

- **Soft access point.** The device starts its own Wi-Fi network (often open, or with a password printed on the label). The phone joins it and sends the home Wi-Fi name and password, usually to a small web server or a UDP port on the device.
- **BLE provisioning.** The device advertises over Bluetooth Low Energy, and the app writes the Wi-Fi credentials to a characteristic. See [Bluetooth Low Energy](lesson:wireless-basics/bluetooth-low-energy).
- **QR or setup codes.** A code on the device or box carries a secret used to authenticate the exchange (as in Matter and Z-Wave S2).
- **Wi-Fi broadcast tricks.** Some cheap devices listen in monitor mode while the phone encodes the credentials in the lengths of broadcast packets. Anyone nearby listening the same way receives the Wi-Fi password.
- **Factory-installed keys.** Each unit is given a unique certificate and key on the production line, so it can prove its identity to the cloud from the first boot.

## Claiming

Once online, the device is **claimed**: bound to the user's account. Vendors do this with a token the app passes to the device, with the device's serial number, or with a code. Weak designs let someone claim a device using only information that's printed on it or guessable, such as a MAC address or a sequential serial.

## What to test

- Is the provisioning channel **encrypted and authenticated**, or does anyone in range see the Wi-Fi password?
- How long does the device stay in **pairing mode**, and can it be put back into it without physical access?
- Can a device be **claimed by someone else**, or re-claimed after it's in use?
- Does a **factory reset** remove the Wi-Fi password, account binding and keys, so a second-hand device doesn't leak its previous owner's network?
- Are per-device keys **unique**, or does every unit share one?

## Recap

- Provisioning gives a new device its network credentials, account link and often its keys; it's the most trusting moment.
- Methods include soft AP, BLE, setup codes, broadcast tricks and factory-installed keys.
- Claiming binds the device to an account; weak claims rely on guessable or printed identifiers.
- Test the channel's protection, the pairing window, claiming, factory reset and key uniqueness.
