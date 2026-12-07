---
title: MQTT and device clouds
summary: How devices talk to their cloud with MQTT, what topics and brokers are, and the authorisation mistakes that let one device see or control others.
minutes: 9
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

## Recap

- MQTT clients publish to and subscribe to topics through a broker; devices hold one connection to the cloud.
- The broker must authenticate each client and limit it to its own topics.
- Common failures: no topic authorisation, shared credentials, guessable IDs, open brokers, plain MQTT, trusting IDs in messages.
- Study your own device freely with your own broker; test the vendor's broker only with permission.
