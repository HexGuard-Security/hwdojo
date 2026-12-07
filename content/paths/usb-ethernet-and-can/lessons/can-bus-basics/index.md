---
title: How CAN bus works
summary: The two-wire bus that connects the computers in cars and machines, how frames and IDs work, and how to listen to one safely.
minutes: 15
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

Field by field, a classic CAN frame with an 11-bit ID:

| Field | Bits | Purpose |
| --- | --- | --- |
| Start of frame | 1 | A dominant (0) bit that synchronises every node |
| Identifier | 11 (29 in extended frames) | Meaning and priority |
| RTR | 1 | Data frame (0) or request for data (1) |
| IDE, r0 | 2 | Standard or extended format |
| DLC | 4 | Data length: 0 to 8 bytes |
| Data | 0–64 | The payload |
| CRC | 15 + delimiter | Error detection |
| ACK | 2 | Any receiver that got the frame correctly writes a dominant bit here |
| End of frame | 7 | Recessive bits |

The ID is also the priority. If two nodes start at once, both send their ID bit by bit; a 0 overrides a 1 on the wire, so the node with the lower ID wins and the other stops and retries. That's **arbitration**.

## Speeds, errors and newer versions

| Bitrate | Typical use |
| --- | --- |
| 125 kbit/s | Body electronics, some industrial networks |
| 250 kbit/s | Trucks and agricultural machinery (J1939), many industrial sensors |
| 500 kbit/s | Most passenger-car powertrain and chassis buses |
| 1 Mbit/s | Short, fast industrial links (CANopen) |

Every node counts errors: a **transmit error counter** and a **receive error counter**. A node with counters below 128 is **error-active** and flags problems loudly; above 128 it becomes **error-passive** and flags them quietly; above 255 on transmit it goes **bus-off** and stops sending. This is how CAN isolates a faulty node, and why connecting at the wrong bitrate shows up as climbing error counters (as on the Bench).

**CAN FD** keeps the arbitration phase the same but switches to a faster bitrate (often 2–5 Mbit/s) for the data, and allows up to 64 bytes. **CAN XL** goes further. Older controllers see CAN FD frames as errors, so mixed buses need care.

## Protocols on top

Raw CAN only moves IDs and bytes. Most systems add a higher layer:

| Protocol | Where | What it adds |
| --- | --- | --- |
| ISO-TP (ISO 15765-2) | Vehicles, diagnostics | Splits messages longer than 8 bytes across frames |
| UDS (ISO 14229) | Vehicle and industrial diagnostics | Request/response services over ISO-TP |
| J1939 | Trucks, buses, agricultural and construction machines | 29-bit IDs carrying a priority, a parameter group number and a source address |
| CANopen | Industrial automation, medical devices, robotics | Object dictionary, network management, standard device profiles |
| DeviceNet | Older factory automation | Connections and device profiles |

## No sender, no authentication

Notice what's missing: nothing in a classic CAN frame says who sent it, and nothing proves it came from the right ECU. Any node on the bus can send any ID. That design choice drives the next Lesson.

## Listening

To read a CAN bus you need a **CAN adapter** (a USB device with a CAN transceiver) and software such as Linux's SocketCAN tools (`candump`, `cansniffer`). In a car, the diagnostic port under the dashboard (OBD-II) has CAN-H and CAN-L on pins 6 and 14.

Listening is passive and safe. Reverse engineering then works like on any bus: change one thing (press a window button, turn the wheel) and look for the ID whose data changes with it.

Higher-level protocols sit on CAN: diagnostics (UDS) uses request and response IDs to read fault codes, read and write memory, and update firmware, usually behind a "security access" challenge.

## A worked example: the Bench's sensor node

On the [Decode a sensor node's CAN bus](lab:decode-the-can-bus) Lab, once the adapter is at the right bitrate, `candump` shows:

```
can0  101   [3]  00 E6 51
can0  101   [3]  00 E7 51
can0  102   [2]  01 2C
can0  6A0   [1]  01
can0  6A1   [8]  01 13 48 4E 2D 32 30 32
```

Reading it like a protocol, not a black box:

- `101` repeats several times a second with 3 bytes: a periodic broadcast. The first two bytes change slowly (`00E6`, `00E7`: 230, 231, a temperature in tenths of a degree?) and the third stays at `0x51` (81: a humidity percentage?). Warming the sensor and watching which bytes move confirms it.
- `102` arrives once a second: a status or heartbeat.
- `6A0` and `6A1` come in pairs: a request and its response. The response's bytes after the first two are ASCII (`HN-202…`).

Writing down each ID, its period, its length and what each byte means builds a **message database**. Automotive and industrial tools store these as DBC files, which decoders such as Wireshark, SavvyCAN or `cantools` then use to show values by name.

## Tools

| Tool | Use |
| --- | --- |
| USB CAN adapters (CANable, PCAN-USB and others) | Connecting a computer to a bus |
| SocketCAN `can-utils` (`candump`, `cansniffer`, `cansend`) | Linux command-line capture and analysis |
| SavvyCAN | Graphical capture, filtering and reverse engineering |
| Wireshark | Decoding CAN and higher layers from a SocketCAN interface |
| `cantools` (Python) | Reading DBC files and decoding captures |
| Logic analyzer with a CAN decoder | Looking at the bus at bit level, including errors |

## Going further

- Read your adapter's documentation for listen-only mode, which guarantees you never transmit (not even acknowledgements) while learning a bus.
- Look at an open CANopen or J1939 specification summary to see how a real higher-layer protocol assigns IDs.

## Recap

- CAN connects many ECUs over a twisted pair, sending bits as a voltage difference, with 120 Ω at each end.
- Frames have an ID (meaning and priority), up to 8 bytes of data, and a CRC; lower IDs win arbitration.
- Classic CAN has no sender field and no authentication.
- A USB CAN adapter and SocketCAN tools let you listen; change one input and watch which ID changes.
- Error counters move nodes from error-active to error-passive to bus-off; a wrong bitrate shows as climbing errors.
- Higher layers (ISO-TP, UDS, J1939, CANopen) give IDs and bytes meaning; record what you learn as a message database.
