---
title: Watching a device phone home
summary: Set up your own network so you can see every host a smart device contacts, what it sends, and whether its TLS holds up. A one-evening setup with a spare Wi-Fi adapter.
status: draft
cover: ./cover.svg
coverAlt: A smart plug connected to a laptop acting as its Wi-Fi access point, with arrows from the laptop to three cloud hostnames, one marked as plain text
related:
  - lesson:device-ecosystems/how-connected-devices-fit-together
  - lesson:smart-home-radios/tls-on-small-devices
  - lesson:device-ecosystems/mqtt-and-device-clouds
  - term:tls
  - term:mqtt
---
The first question about any connected device is "who does it talk to, and what does it say?" The answer maps the cloud side of the product and often finds the first issue. All you need is to put a machine you control between the device and the internet.

## The setup

Use a Linux laptop (or a small single-board computer) with two network connections: one to the internet (Ethernet or your normal Wi-Fi) and a second Wi-Fi adapter that can act as an access point.

1. Create an access point on the second adapter with `hostapd` (or your distribution's hotspot feature), with its own network name and password.
2. Run a DHCP and DNS server on it (`dnsmasq` does both) and enable forwarding with NAT to the internet connection.
3. Provision the device onto this network with its normal app.

Now every packet the device sends passes through your machine. Nothing about the vendor's systems changes: you're only watching your own device's traffic.

## Step 1: names

`dnsmasq` can log every DNS query. Power-cycle the device and use it for a few minutes: press buttons, use every app feature, trigger an update check. The log becomes a list of hostnames:

```
query[A] time.example-ntp.org from 192.168.50.23
query[A] mqtt.eu.vendor-cloud.example from 192.168.50.23
query[A] ota.vendor-cloud.example from 192.168.50.23
query[A] logs.vendor-cloud.example from 192.168.50.23
```

Each name is a part of the system: time, device connection, updates, telemetry.

## Step 2: connections

Capture on the access point interface with Wireshark or `tcpdump -i wlan1 -w device.pcap`. In Wireshark, **Statistics → Conversations** lists every host and port the device used and how much it sent. Look for:

- **Plain protocols:** HTTP on port 80, MQTT on 1883, raw TCP or UDP. Follow the stream and read it.
- **TLS** on 443 or 8883: the handshake shows the server name (SNI) and protocol version even though the content is encrypted.
- **Odd ports and peer-to-peer traffic**, common in cameras.
- **What's sent at boot** versus when you use the device.

## Step 3: does TLS hold?

Redirect one hostname to your own machine (a `dnsmasq` `address=` line) and run an intercepting proxy there with a certificate the device shouldn't trust. Watch the device:

- It keeps working and the proxy shows the content: **it doesn't verify certificates**.
- It fails but retries over plain HTTP: **it falls back**.
- It refuses and keeps refusing: good. Note whether it eventually gives up, retries forever, or reboots.

Change one hostname at a time, so you know which connection behaves which way. Updates (`ota.…`) are the most important to check.

## Writing it down

End with a table: hostname, port, protocol, encrypted or not, certificate verified or not, what's sent. It's the first page of an assessment's system map and the basis of the next Lessons on the cloud, the app and updates.
