---
title: Companion apps
summary: Why the phone app is often the fastest way to understand a device, how to unpack an Android or iOS app, and what to look for inside.
minutes: 14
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

## Where things are in an APK

| Path in the APK | Contains |
| --- | --- |
| `AndroidManifest.xml` | Permissions, exported components, deep links, network security config reference |
| `classes*.dex` | Java or Kotlin code (decompile with jadx) |
| `lib/<arch>/*.so` | Native libraries |
| `assets/` | Bundled files: certificates, configs, JavaScript bundles (`index.android.bundle` for React Native) |
| `res/xml/network_security_config.xml` | Which CAs the app trusts and whether it pins certificates |
| `res/values/strings.xml` | Strings, sometimes API keys and hostnames |

Cross-platform frameworks change where the logic lives: React Native in `assets/index.android.bundle` (JavaScript, sometimes Hermes bytecode), Flutter in `lib/<arch>/libapp.so` (compiled Dart), Xamarin in .NET assemblies.

## A worked example

From your own camera's Android app:

```
$ jadx -d out camera-app.apk
$ grep -rn "https://" out/sources | grep -v google | head -3
out/sources/com/vendor/api/Api.java:  BASE = "https://api.vendor-cloud.example/v2/"
$ grep -rn "AES\|SecretKeySpec" out/sources | head -3
out/sources/com/vendor/lan/LanCrypto.java:  new SecretKeySpec("4f7a…".getBytes(), "AES")
$ cat out/resources/res/xml/network_security_config.xml
<base-config cleartextTrafficPermitted="true">
```

Three leads in minutes: the cloud API base, a **fixed AES key** for local network commands (shared by every user of the app), and **cleartext traffic allowed**, so some requests may go over plain HTTP. Each needs confirming by watching the app run, but each is a likely finding.

## What good looks like

- **No secrets in the app** that are the same for every user; per-user or per-device keys come from the server after login.
- **Every check enforced by the device or the cloud**, never only in the app.
- **Cleartext traffic disabled** and the server certificate verified (pinning where appropriate).
- Debug builds, test endpoints and logging removed from release builds.

## Recap

- The app speaks every protocol the device and cloud use, so it's often the quickest way in.
- Android APKs are easy to get and decompile; iOS apps are encrypted, so start with Android.
- Look for endpoints, secrets, command formats, app-only checks, debug settings and update handling.
- Combine reading the code with watching the app's traffic against your own device.
- Know where things live in an APK (manifest, dex, native libraries, assets, network security config) and how frameworks move the logic.
- Fixed keys and cleartext permissions found in the app are strong leads to confirm by watching it run.
