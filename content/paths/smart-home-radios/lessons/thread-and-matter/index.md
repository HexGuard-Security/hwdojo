---
title: Thread and Matter
summary: Thread, an IP mesh on the same radio as Zigbee, and Matter, the application standard that runs over Thread and Wi-Fi, with what they changed about joining and trust.
minutes: 14
status: draft
---
## An IP network for small devices

**Thread** uses the same IEEE 802.15.4 radio as Zigbee, but carries IPv6. Every device has an IP address, and a **border router** (often built into a smart speaker or hub) connects the Thread mesh to the home's Wi-Fi and Ethernet. Inside the mesh, routers relay traffic as in Zigbee, and sleepy end devices talk through a parent.

Because it's IP, the usual network tools and ideas apply: addresses, UDP, service discovery. That's useful when testing: once you're on the network, it looks like any other.

## Matter

**Matter** is an application standard backed by most large smart-home vendors. It defines device types and their clusters (much like Zigbee's), and it runs over Thread, Wi-Fi or Ethernet. The goal is that a Matter lock works with any Matter controller, whatever the brand.

Security was designed in from the start rather than added later:

- Every device carries a **device attestation certificate** chained to its manufacturer, which a controller checks to confirm it's a genuine, certified product.
- Joining (called **commissioning**) uses a setup code, usually a QR code or an 11-digit number on the device, to run a password-authenticated key exchange (PAKE). Someone listening to commissioning can't recover the keys without the code.
- After commissioning, each controller (a "fabric") gets its own credentials on the device, so several ecosystems can share one device without sharing keys.

## What's left to look at

Strong protocols move the problems elsewhere:

- **The setup code.** It's printed on the device and the box. Anyone who photographs it, or finds it in a second-hand device's packaging, can commission the device when it's in pairing mode.
- **Commissioning windows.** How long does the device accept new controllers, and can that window be opened without physical access?
- **Implementation bugs.** Matter and Thread stacks are large, and parsers in small devices are a classic source of memory-safety bugs.
- **The rest of the device.** Debug ports, flash contents and the vendor's own cloud features sit outside the Matter standard and get the usual scrutiny.
- **Factory reset and resale.** Does a reset really remove all fabrics and keys?

## Thread roles

| Role | Job | Typical devices |
| --- | --- | --- |
| Border router | Connects the Thread mesh to Wi-Fi and Ethernet | Smart speakers, hubs, some routers |
| Leader | Manages router IDs and network data (elected automatically) | Any router-capable device |
| Router | Relays traffic, always on | Mains-powered plugs and bulbs |
| End device / sleepy end device | Talks through a parent, sleeps to save power | Sensors, battery locks |

A Thread network is protected by a **network key** shared by its members and an **active operational dataset** (network name, PAN ID, channel, mesh-local prefix). Devices get it during commissioning; the dataset is what you'd need to sniff a Thread network you own.

## Commissioning, step by step

1. **Discovery:** the new device advertises over BLE (or on the network) that it's ready to be commissioned.
2. **PASE:** the controller and device run a password-authenticated key exchange using the setup code from the QR code or the 11-digit number.
3. **Attestation:** the controller checks the device attestation certificate chain against the certification database.
4. **Network credentials:** the controller gives the device the Thread dataset or Wi-Fi credentials.
5. **Operational certificate:** the controller's fabric issues the device an operational certificate (NOC); from now on they authenticate with certificates (CASE), not the setup code.

The QR code carries an **onboarding payload** beginning `MT:`: it encodes the vendor and product IDs, the discriminator (to find the right device among several) and the setup passcode. Anyone who reads it can commission the device while its commissioning window is open, which is why reset devices should be handled like new ones.

## A worked example: what a reset leaves

On a Matter plug you own, already added to one ecosystem:

1. Open a second commissioning window from the first ecosystem's app and add the plug to a second ecosystem: both control it, each with its own fabric.
2. Factory-reset the plug and check both apps: a good implementation removes **both** fabrics, and the plug no longer answers either controller.
3. Check whether the reset also cleared the Wi-Fi credentials (try the plug's setup network). Anything left is what a second-hand buyer would inherit.

## What good looks like

- Setup codes printed only on the device and its packaging, **unique per device**.
- Commissioning windows that open only by a **local action** and close after minutes.
- **Factory reset** that removes every fabric, network credential and key.
- Regular **updates** to the Thread and Matter stacks, which are large and evolving.

## Recap

- Thread is an IPv6 mesh on 802.15.4, joined to the home network through a border router.
- Matter is an application standard over Thread, Wi-Fi or Ethernet, built for devices that work across brands.
- Matter checks that devices are genuine with attestation certificates and protects commissioning with a PAKE based on a setup code.
- Look at setup-code exposure, commissioning windows, stack bugs, the rest of the device, and what a reset leaves behind.
- Thread roles: border router, leader, routers, end devices; the operational dataset holds the network's identity and key.
- Matter commissioning: discovery, PASE with the setup code, attestation, network credentials, then an operational certificate for each fabric.
