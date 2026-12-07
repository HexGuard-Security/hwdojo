---
title: TLS on small devices
summary: How devices use TLS to reach their cloud, the checks that make it secure, the shortcuts that undo it, and how to test a device's TLS on your own network.
minutes: 15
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

## The handshake in brief

A TLS 1.2 or 1.3 connection starts with a handshake:

1. **ClientHello:** the device lists the versions and cipher suites it supports, and the server name it wants (SNI).
2. **ServerHello and certificate:** the server picks a version and suite, and sends its certificate chain.
3. **Verification:** the device checks the chain, dates and name, as above. This is the step embedded devices skip.
4. **Key exchange:** both sides derive session keys (ECDHE in modern suites, giving forward secrecy).
5. **Client certificate** (if mutual TLS): the device proves its identity with its own key.

A capture of a device's connection (without decrypting anything) already shows its TLS version, offered cipher suites and SNI, which tell you which library it uses and how old it is.

## TLS libraries on small devices

| Library | Where | Notes |
| --- | --- | --- |
| Mbed TLS | Many microcontroller SDKs (ESP-IDF, STM32, Nordic) | Verification controlled by `MBEDTLS_SSL_VERIFY_REQUIRED` / `NONE` / `OPTIONAL` |
| wolfSSL | Commercial and open-source embedded products | Small footprint; `wolfSSL_CTX_set_verify` sets the mode |
| BearSSL | Very small devices | Minimal, constant-time |
| OpenSSL, BoringSSL | Embedded Linux devices | Full-featured; `SSL_VERIFY_NONE` disables verification |

In a firmware image, the verify setting is often visible: a call that sets `VERIFY_NONE` or `OPTIONAL`, or a custom verification callback that always returns success. Strings such as library version banners tell you how old the library is, and whether it has known vulnerabilities.

## A worked example: testing your own device

With your device on a network you control (see [Watching a device phone home](article:watching-a-device-phone-home)):

1. Redirect its cloud hostname to a machine running an intercepting proxy such as mitmproxy, which presents its own CA's certificate.
2. Reboot the device. If its connection succeeds and the proxy shows decrypted MQTT or HTTPS content, it doesn't verify certificates.
3. If it fails, try a certificate for the right name signed by a CA the device shouldn't trust, then a valid public certificate for a **different** name: each failure or success tells you which check exists.
4. Block TLS entirely and watch for a retry over plain HTTP or MQTT on port 1883.

Record each result, with the captured ClientHello, as evidence.

## What good looks like

- Verification **required**, with the device's clock set reliably (or expiry handled sensibly) and names checked.
- **Pinning** to the vendor's CA, with a plan for rotating it before it expires.
- **Per-device client certificates**, with keys generated on the device or in a secure element.
- **TLS 1.2 or 1.3 only**, modern cipher suites, and a maintained library.
- No plain-text fallback.

## Recap

- TLS protects a device's cloud connection only if the device verifies the server's certificate chain, expiry and name.
- Pinning narrows trust to the vendor's own CA or key; client certificates identify the device.
- Common failures: verification switched off, no name check, no clock, plain fallback, a shared client key, old versions.
- Test on your own network with an interception setup, and read the trust material in the firmware.
- A capture of the ClientHello shows version, cipher suites and server name; the library's verify setting is often visible in firmware.
- Test your own device with an intercepting proxy in steps: untrusted CA, wrong name, then blocked TLS.
