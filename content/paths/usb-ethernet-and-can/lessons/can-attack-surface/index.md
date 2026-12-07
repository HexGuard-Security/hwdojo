---
title: The CAN attack surface
summary: What an attacker on a CAN bus can do, how they get there, and the defences that newer vehicles and machines add.
minutes: 12
status: draft
---
## Being on the bus is the hard part

Because CAN has no authentication, any node can send any message. The question that decides most attacks is how to become a node:

- **Physical access:** the diagnostic port, or a connector behind a panel, a headlight or a wing mirror where a CAN bus runs.
- **A compromised ECU:** the infotainment unit or a telematics box with a cellular connection is software on a network; take it over and you can send on its bus.
- **An add-on device:** insurance dongles and fleet trackers plugged into the diagnostic port, which are themselves connected to the internet.

## What a node can do

- **Inject frames:** send an ID that a real ECU normally sends. Receivers act on it: unlock doors, change what the dashboard shows. Real ECUs keep sending too, so attackers send faster or at the right moments.
- **Diagnostics:** use UDS to read and write ECU memory or start a firmware update. Most ECUs protect this with a "security access" seed-and-key challenge; weak or leaked key algorithms are a common finding.
- **Denial of service:** flood the bus with a high-priority ID (it always wins arbitration), or force a target ECU off the bus by deliberately corrupting its frames until its error counters shut it down.

## Defences

- **Gateways** that split the vehicle into separate buses and only forward the messages each side needs, so infotainment can't send brake messages.
- **Message authentication** (for example AUTOSAR SecOC): a short MAC and freshness counter in each frame, which receivers check.
- **Intrusion detection** that notices frames arriving at the wrong rate or from the wrong place.
- **Hardened diagnostics:** strong security access and diagnostics allowed only in safe states.

## Defences in more depth

| Defence | How it works | What it stops | Limits |
| --- | --- | --- | --- |
| Gateways and segmentation | Separate buses per domain; the gateway forwards only listed IDs in allowed directions | A compromised infotainment unit reaching powertrain or brakes | Only as good as its forwarding rules and its own software |
| Message authentication (AUTOSAR SecOC) | Each protected frame carries a truncated MAC and a freshness value (counter or time), computed with a key shared by sender and receivers | Forged and replayed frames on protected IDs | Uses payload space; key management across ECUs is hard |
| Intrusion detection | Watches frame timing, rates and contents against what's normal | Many injection and flooding patterns, by detection rather than prevention | False positives; needs a response plan |
| Hardened diagnostics | Security access with per-ECU keys held in a hardware security module, or certificate-based authentication (UDS service 0x29); diagnostics only when stationary | Using diagnostics to read or write ECU memory | Leaked keys or weak algorithms undo it |
| Secure boot and signed updates on ECUs | As in [Secure boot](lesson:embedded-security/secure-boot) | Persistent changes to an ECU's firmware | Doesn't stop runtime message injection |

For vehicles, the standards **ISO/SAE 21434** (cybersecurity engineering) and **UNECE R155** (a type-approval requirement in many countries) now require manufacturers to manage these risks across a vehicle's life. Industrial CAN systems (CANopen, J1939 machinery) mostly rely on physical isolation, because their protocols have little or no security built in.

## Assessing a product's CAN design

Much of an assessment can be done from documentation and passive listening:

- Which buses exist, and which ECUs or nodes sit on each? Is anything internet-connected on the same bus as safety functions?
- Which IDs cross the gateway, in which direction?
- Are safety-relevant messages authenticated, and how are keys provisioned?
- How is diagnostic access protected, and in which vehicle or machine states is it allowed?
- What does a node do when it sees unexpected traffic or errors?

## Testing responsibly

Never inject frames into a vehicle being driven or a machine in use. Work on a bench setup (ECUs on a table with a power supply) or a stationary vehicle you own, and know how to disconnect quickly. Safety-critical systems can behave in ways you don't expect.

## Try it on the Bench

[Decode a sensor node's CAN bus](lab:decode-the-can-bus) puts you on a small industrial bus. Find the bitrate, decode the broadcasts, learn the request format from the gateway, and find the request it never sends.

## Recap

- Getting onto the bus, physically or through a connected ECU or dongle, is the main hurdle.
- On the bus: inject frames, use diagnostics behind security access, or deny service through arbitration or error counters.
- Gateways, message authentication, intrusion detection and hardened diagnostics are the defences.
- Test on the bench or a stationary vehicle you own, never on a moving one.
- Gateways, SecOC, intrusion detection, hardened diagnostics and signed ECU firmware each stop different things; ISO/SAE 21434 and UNECE R155 now require managing these risks.
