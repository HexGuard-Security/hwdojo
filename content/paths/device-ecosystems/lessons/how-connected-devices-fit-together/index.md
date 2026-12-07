---
title: How a connected device fits together
summary: The parts of a typical connected product (device, hub, cloud, app, update service), the trust between them, and how to map them before testing.
minutes: 13
status: draft
---
## More than a box

Take a smart plug. The plug itself has a microcontroller with Wi-Fi. When you press a button in the phone app, the command usually doesn't go straight to the plug: it goes from the app to the vendor's cloud, and from the cloud down to the plug over a connection the plug keeps open. Readings go the other way. Updates come from yet another server.

A typical connected product has:

- **The device**, with its firmware, radios and debug ports.
- Sometimes a **hub or bridge** that translates a mesh radio (Zigbee, Z-Wave, Thread) to the home network.
- A **cloud service**: device connection endpoints (often MQTT), a user API for the app, and a web dashboard.
- A **companion app** on the phone.
- An **update service** that serves firmware images.
- Sometimes **local control**: the app talks to the device directly on the home network.

## Trust between the parts

Each arrow between those parts carries a trust decision. Ask, for each one:

- **How does each side know who the other is?** A per-device certificate, a shared key in every firmware, a user's password, nothing?
- **What does the receiver check?** Does the cloud check that this user owns this device before forwarding a command? Does the device check that a command really came from the cloud?
- **What happens if a part is replaced?** If you stand in for the cloud on your network, does the device obey you? If you write your own client, does the cloud treat you as a device?

Many serious findings are about these arrows rather than any one part: a cloud API that forwards commands to any device ID, or a device that accepts commands from anyone on the local network.

## Mapping it

Before testing, draw the system. Sources:

- **The device's traffic**: which hosts it contacts at boot and when used (see [Watching a device phone home](article:watching-a-device-phone-home)).
- **The firmware**: hostnames, URLs, certificates, MQTT topics.
- **The app**: API endpoints and how it authenticates.
- **The documentation** and any developer API.

Then mark what you own (the device, the app on your phone, your network) and what you don't (the vendor's servers). That line decides what you can test freely and what needs permission.

## A worked example: mapping a smart plug

From your own plug, its firmware and its app:

| Link | How it's protected | Who is trusted | Question to test |
| --- | --- | --- | --- |
| App → cloud API | HTTPS, user's login token | The user's account | Does the API check the user owns the device ID in each request? |
| Cloud → plug | MQTT over TLS, port 8883 | A per-device client certificate | Is the certificate unique per plug? Does the plug verify the broker? |
| App → plug (local control) | Plain TCP on port 6668, a key in the app | Anyone on the LAN with the key | Is the key the same for every plug? |
| Update server → plug | HTTPS download, image signed | The vendor's signing key | Does the plug check the signature, or only the HTTPS? |
| Setup | Soft AP, then a token from the cloud | Whoever does setup | See [Pairing and provisioning](lesson:smart-home-radios/pairing-and-provisioning) |

Each row is a test, and the questions in the right-hand column are exactly what the following Lessons cover.

## Typical architectures

| Pattern | Example | Where the trust sits |
| --- | --- | --- |
| Cloud-only | Plug controlled only through the vendor's servers | The cloud's authorisation checks |
| Hub-based | Zigbee sensors reporting to a hub, which talks to the cloud | The hub: radio security on one side, cloud credentials on the other |
| Local-first | Matter or a local API, with the cloud optional | The device's own authentication on the LAN |
| White-label platform | Many brands on one vendor's cloud and module | A shared platform: one flaw affects many brands |

The last row is worth remembering: many cheap devices from different brands run the same module and cloud platform. Finding which platform a device uses (from its firmware, app or traffic) tells you about every other product built on it.

## What good looks like

- Every link **authenticated in both directions** with per-device credentials.
- The cloud **authorises every request** against the user's relationship to the device.
- **Local control** authenticated, not trusted because it's on the LAN.
- A clear, documented **trust boundary** for each part, so an assessment can test it.

## Recap

- A connected product is a device plus possibly a hub, a cloud, an app, an update service and local control.
- Every link between parts carries a trust decision: who is the other side, and what's checked.
- The worst findings often sit between parts, such as a cloud that doesn't check ownership.
- Map the system from traffic, firmware, app and docs, and mark what you're allowed to test.
- Map each link with its protection, who's trusted and the question to test; many brands share one white-label platform.
