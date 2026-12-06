---
title: How CAN bus works
summary: The two-wire bus that connects the computers in cars and machines, how frames and IDs work, and how to listen to one safely.
minutes: 9
status: draft
---
## A bus for many small computers

A modern car has dozens of electronic control units (ECUs): engine, brakes, doors, dashboard, infotainment. They talk over **CAN** (Controller Area Network), a bus designed in the 1980s to be cheap, reliable and resistant to electrical noise. Trucks, tractors, lifts, medical equipment and industrial machines use it too.

## Two wires, differential

CAN uses a twisted pair, **CAN-H** and **CAN-L**. Bits are sent as the *difference* between the two wires, which makes the bus robust against noise. The bus has a 120 Ω resistor at each end. Typical speeds are 125, 250 or 500 kbit/s (CAN FD, a newer version, goes faster in the data part of a frame).

Every node hears every frame. There's no master: any node can start sending when the bus is idle.

## Frames and IDs

A CAN frame carries:

- An **identifier** (11 bits, or 29 in the extended format). It says *what* the message is (engine speed, a door command), not who sent it or who should receive it.
- Up to **8 bytes of data** (64 in CAN FD).
- A CRC and acknowledgement bits.

The ID is also the priority. If two nodes start at once, both send their ID bit by bit; a 0 overrides a 1 on the wire, so the node with the lower ID wins and the other stops and retries. That's **arbitration**.

## No sender, no authentication

Notice what's missing: nothing in a classic CAN frame says who sent it, and nothing proves it came from the right ECU. Any node on the bus can send any ID. That design choice drives the next Lesson.

## Listening

To read a CAN bus you need a **CAN adapter** (a USB device with a CAN transceiver) and software such as Linux's SocketCAN tools (`candump`, `cansniffer`). In a car, the diagnostic port under the dashboard (OBD-II) has CAN-H and CAN-L on pins 6 and 14.

Listening is passive and safe. Reverse engineering then works like on any bus: change one thing (press a window button, turn the wheel) and look for the ID whose data changes with it.

Higher-level protocols sit on CAN: diagnostics (UDS) uses request and response IDs to read fault codes, read and write memory, and update firmware, usually behind a "security access" challenge.

## Recap

- CAN connects many ECUs over a twisted pair, sending bits as a voltage difference, with 120 Ω at each end.
- Frames have an ID (meaning and priority), up to 8 bytes of data, and a CRC; lower IDs win arbitration.
- Classic CAN has no sender field and no authentication.
- A USB CAN adapter and SocketCAN tools let you listen; change one input and watch which ID changes.
