---
title: TLS on small devices
summary: How devices use TLS to reach their cloud, the checks that make it secure, the shortcuts that undo it, and how to test a device's TLS on your own network.
minutes: 10
status: draft
---
## Why TLS, and why it goes wrong

Most connected devices talk to a cloud service: to report readings, receive commands and fetch updates. **TLS** (the protocol behind HTTPS) encrypts that connection and, if done properly, proves the device is talking to the real server.

On a phone or laptop, TLS is handled by a well-tested operating system library with an up-to-date list of trusted certificate authorities. On a microcontroller with a few hundred kilobytes of memory, the developer picks a small TLS library, decides what to trust, and makes choices that are easy to get wrong.

## What proper TLS checks

When the device connects, the server presents a **certificate**. The device should check that:

1. It chains to a **certificate authority** the device trusts.
2. It hasn't expired (which needs the device to know the time).
3. Its name matches the server the device meant to reach.

Many devices go further with **certificate pinning**: they trust only their vendor's own CA or a specific key, not the whole public list. Devices also often present their own **client certificate**, so the server knows which device is connecting.

## The shortcuts

- **No verification at all.** The library's "verify peer" option is switched off, often left over from development. Any certificate is accepted, so anyone in the middle can read and change the traffic.
- **Chain checked, name not checked.** Any valid certificate for any domain is accepted.
- **No clock.** A device with no real-time clock may skip expiry checks, or fail when certificates are renewed.
- **Plain fallback.** If TLS fails, the device retries over plain HTTP or MQTT.
- **One client key for every device**, stored in the firmware. Extract it once and you can impersonate any device to the cloud.
- **Old protocol versions and weak cipher suites** kept for compatibility.

## Testing it

On a network you control, put the device behind a machine that intercepts its traffic (an intercepting proxy, or a router running a TLS interception tool) and present a certificate the device shouldn't trust:

- If the device carries on as normal, it doesn't verify certificates.
- Present a valid certificate for a different domain to test name checking.
- Block TLS entirely and watch whether it falls back to plain text.

Pair this with the firmware: the CA bundle, the pinned keys and the client certificate and key are usually files or arrays you can find, as in [Hunting for secrets](lesson:firmware-analysis/hunting-secrets).

## Recap

- TLS protects a device's cloud connection only if the device verifies the server's certificate chain, expiry and name.
- Pinning narrows trust to the vendor's own CA or key; client certificates identify the device.
- Common failures: verification switched off, no name check, no clock, plain fallback, a shared client key, old versions.
- Test on your own network with an interception setup, and read the trust material in the firmware.
