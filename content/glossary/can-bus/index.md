---
title: "CAN bus"
aka:
- "Controller Area Network"
- "CAN"
definition: "A two-wire differential bus that connects the control units in vehicles and machines, with no sender field or authentication in classic frames."
status: draft
related:
- lesson:usb-ethernet-and-can/can-bus-basics
- lesson:usb-ethernet-and-can/can-attack-surface
- term:ecu
---
Every node hears every frame. The frame ID says what the message is and sets its priority: lower IDs win arbitration.
