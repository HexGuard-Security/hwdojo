---
title: Thread and Matter
summary: Thread, an IP mesh on the same radio as Zigbee, and Matter, the application standard that runs over Thread and Wi-Fi, with what they changed about joining and trust.
minutes: 9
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

## Recap

- Thread is an IPv6 mesh on 802.15.4, joined to the home network through a border router.
- Matter is an application standard over Thread, Wi-Fi or Ethernet, built for devices that work across brands.
- Matter checks that devices are genuine with attestation certificates and protects commissioning with a PAKE based on a setup code.
- Look at setup-code exposure, commissioning windows, stack bugs, the rest of the device, and what a reset leaves behind.
