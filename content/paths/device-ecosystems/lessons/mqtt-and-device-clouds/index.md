---
title: MQTT and device clouds
summary: How devices talk to their cloud with MQTT, what topics and brokers are, and the authorisation mistakes that let one device see or control others.
minutes: 14
status: draft
---
## Publish and subscribe

**MQTT** is a small messaging protocol used by a huge number of connected devices. A device opens one TCP connection (usually TLS, port 8883; plain MQTT is port 1883) to a **broker**, then:

- **publishes** messages to **topics**, such as `devices/PLG-001234/state`, and
- **subscribes** to topics it wants to hear, such as `devices/PLG-001234/cmd`.

The broker passes each message to everyone subscribed to its topic. The cloud's own services subscribe to device topics to collect readings, and publish to command topics to control devices. Topics can use wildcards when subscribing: `+` matches one level, `#` matches everything below.

```
plug  → publish   devices/PLG-001234/state   {"on":true,"watts":42}
cloud → publish   devices/PLG-001234/cmd     {"on":false}
plug  ← receives  devices/PLG-001234/cmd     (it subscribed)
```

## Who may publish and subscribe

The broker should check two things for every client: **who it is** (a username and password, a token, or a client certificate) and **what it may do** (which topics it can publish to and subscribe to). A device should only reach its own topics.

## The mistakes that matter

- **No authorisation on topics.** A device's credentials let it subscribe to `devices/#` and receive every other customer's readings, or publish commands to them.
- **Shared credentials.** Every device logs in with the same username and password from the firmware. Combined with weak topic rules, one extracted device exposes the whole fleet.
- **Guessable device IDs** in topic names, so an attacker can address other devices even without wildcards.
- **Open brokers.** Brokers left on the internet with no authentication at all; search engines for internet-connected services find them.
- **Plain MQTT** on port 1883 with credentials in clear text.
- **Trusting message content**: the cloud believes the device ID inside a message rather than the identity it authenticated with.

## Testing within your limits

You can safely study what your own device does: capture its connection on your network, read its broker address, topics and credentials from the firmware, and run your own broker that the device connects to (by redirecting its hostname on your network) to see what it publishes and which commands it obeys.

Trying wildcards or other devices' topics on the vendor's broker is testing their system and their customers' data: do that only with the vendor's permission, for example through a bug bounty that covers it.

## Packets and features worth knowing

| Feature | What it is | Why it matters |
| --- | --- | --- |
| CONNECT | Client ID, username, password, keep-alive, will message | Credentials travel here; in plain MQTT they're readable |
| QoS 0, 1, 2 | Delivery guarantees | Retries can repeat commands |
| Retained messages | The broker keeps the last message on a topic and gives it to new subscribers | A command left retained runs again whenever a device reconnects |
| Last will | A message the broker publishes if a client disappears | Often reveals device IDs and topic structure |
| `$SYS/#` topics | Broker statistics | On a misconfigured broker, shows connected clients and versions |
| Wildcards `+`, `#` | Subscribe to many topics | Where missing authorisation shows up |

## A worked example: your own device and your own broker

1. From the firmware (strings) you find `mqtts://iot.vendor-cloud.example:8883`, topics `dev/<id>/state` and `dev/<id>/cmd`, and a client certificate.
2. On your network, point the hostname at your own Mosquitto broker with a TLS certificate from your own CA. If the device connects anyway, it doesn't verify the broker (see [TLS on small devices](lesson:smart-home-radios/tls-on-small-devices)).
3. Once it's connected to your broker, `mosquitto_sub -t '#' -v` shows everything it publishes:

```
dev/PLG-001234/state {"on":true,"watts":41.8,"fw":"1.4.2"}
dev/PLG-001234/will  offline
```

4. Publish `{"on":false}` to `dev/PLG-001234/cmd` and the plug switches off: you now know its command format, without touching the vendor's systems.

What you still don't know (whether the vendor's broker would let one plug's credentials read another's topics) is a question for the vendor, through their security contact or bug bounty.

## What good looks like

- **TLS everywhere**, with the device verifying the broker.
- **Per-device credentials** (client certificates) and **topic authorisation** tied to the identity: a device can only publish and subscribe to its own topics.
- **Random, unguessable** device IDs in topics.
- Commands carry a **timestamp or counter**, so retained or repeated messages don't act twice.
- Brokers never exposed without authentication.

## Recap

- MQTT clients publish to and subscribe to topics through a broker; devices hold one connection to the cloud.
- The broker must authenticate each client and limit it to its own topics.
- Common failures: no topic authorisation, shared credentials, guessable IDs, open brokers, plain MQTT, trusting IDs in messages.
- Study your own device freely with your own broker; test the vendor's broker only with permission.
- Retained messages, last wills and `$SYS` topics leak structure; commands need freshness.
- Learn a device's topics and commands with your own broker; ask the vendor about theirs.
