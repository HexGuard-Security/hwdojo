---
title: Companion apps
summary: Why the phone app is often the fastest way to understand a device, how to unpack an Android or iOS app, and what to look for inside.
minutes: 9
status: draft
---
## The app knows the protocol

The companion app has to speak every protocol the device and the cloud understand: the BLE characteristics, the local network commands, the cloud API, the provisioning steps. Its developers wrote it for convenience, not secrecy, and it ships to millions of phones. Reading it is often faster than reverse engineering the firmware.

## Getting the app

- **Android** apps are **APK** files (zip archives). You can pull an installed app's APK from your own phone with Android's debugging tools, or download it from a mirror (check the signature matches the store version).
- **iOS** apps are **IPA** files, encrypted by the App Store. Reading them needs a jailbroken device or a decrypted copy, so researchers usually start with the Android version of the same app.

## Unpacking

An APK contains the app's code (`classes.dex`), resources, and often native libraries (`.so` files) for the parts written in C or C++. A decompiler such as **jadx** turns the code back into readable Java. Many apps are built with cross-platform frameworks, where the interesting logic is in a JavaScript bundle or a Dart snapshot instead.

Native libraries open in Ghidra like firmware, and vendors often hide their most sensitive code there, sometimes the same code as in the device.

## What to look for

- **API endpoints and hostnames**, which map the cloud side of the system.
- **Hardcoded secrets**: API keys, cloud credentials, encryption keys for local or BLE commands, MQTT passwords.
- **Command formats**: how the app builds a BLE write or a local network packet, which tells you exactly what the device accepts.
- **Checks done only in the app**: a PIN or a permission checked on the phone and never by the device or the cloud.
- **Debug and test settings**: staging servers, hidden menus, logging switches.
- **Firmware update handling**: where images come from and whether the app checks them.

## Watching it run

Reading the code tells you what could happen; watching tells you what does. Run the app against your own device and capture its traffic through an intercepting proxy on your network. Apps that pin certificates need that check bypassed first, on a test phone you control, using instrumentation tools such as Frida.

## Recap

- The app speaks every protocol the device and cloud use, so it's often the quickest way in.
- Android APKs are easy to get and decompile; iOS apps are encrypted, so start with Android.
- Look for endpoints, secrets, command formats, app-only checks, debug settings and update handling.
- Combine reading the code with watching the app's traffic against your own device.
