---
title: Pairing and provisioning
summary: How a new device gets onto a network and gets its keys, the common provisioning methods (soft AP, BLE, QR codes, factory keys), and what to test at each step.
minutes: 13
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

## Methods compared

| Method | Credentials exposed to | Authentication of the device | Notes |
| --- | --- | --- | --- |
| Open soft AP, plain HTTP | Anyone in range during setup | None | Common and weak |
| Soft AP with WPA2 password on the label, HTTPS or encrypted payload | Someone who has seen the label | Weak (shared or printed secret) | Better |
| BLE, Just Works | Anyone in range who captures it | None | Common on cheap devices |
| BLE with LE Secure Connections and a code | Nobody passively | Proof of possession of the code | Good |
| Broadcast encoding (packet lengths) | Anyone listening in monitor mode | None | Leaks the Wi-Fi password by design |
| Matter / Z-Wave S2 style (PAKE with a setup code) | Nobody passively | Device attestation plus setup code | Strong |
| Factory-provisioned certificate | N/A for network credentials; strong device identity | Strong, per device | Pairs well with any of the above |

## A worked example: provisioning your own plug

A plug you own uses soft AP provisioning:

1. Put it into setup mode. It creates an open network `Plug-3F2A`.
2. On a laptop joined to that network, capture traffic while the phone app sends your Wi-Fi details.
3. The capture shows an HTTP POST to `192.168.4.1/config` with `ssid=HomeNet&pass=…` in plain text, plus a `token` the app got from the cloud for claiming.
4. After setup, the plug's open network disappears. Pressing its button for 5 seconds brings setup mode back: physical access is required, which is good.
5. Factory reset, then read the plug's flash: the Wi-Fi password is gone, but the cloud claim token isn't. A second-hand buyer could inherit the previous owner's cloud binding.

Two findings (plain-text credentials during setup, and a reset that leaves the claim token), each with a clear fix.

## What good looks like

- An **authenticated, encrypted** provisioning channel based on something only the owner has (a code on the device, a QR code, a button press with a short window).
- **Claiming** with a one-time token from the app, verified by the cloud, never with a printed or broadcast identifier alone.
- Setup mode entered only by a **local physical action**, closing automatically.
- **Factory reset** that clears network credentials, account bindings and user data.
- **Per-device identity** installed at the factory, so the cloud knows which device it's talking to.

## Recap

- Provisioning gives a new device its network credentials, account link and often its keys; it's the most trusting moment.
- Methods include soft AP, BLE, setup codes, broadcast tricks and factory-installed keys.
- Claiming binds the device to an account; weak claims rely on guessable or printed identifiers.
- Test the channel's protection, the pairing window, claiming, factory reset and key uniqueness.
- Compare provisioning methods by who sees the credentials and whether the device is authenticated; PAKE with a setup code is strongest.
- Test your own device's setup traffic and what a factory reset really removes.
