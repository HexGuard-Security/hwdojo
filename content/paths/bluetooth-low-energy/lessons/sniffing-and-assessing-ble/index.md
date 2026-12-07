---
title: Sniffing and assessing a BLE device
summary: Choose and set up a BLE sniffer, capture a connection from its first packet, read it in Wireshark, see plaintext through HCI logs when the air is encrypted, and run a structured assessment of a BLE device with a test plan, common findings and what good looks like.
minutes: 25
status: draft
---
## Two ways to see the traffic

There are two places to watch BLE traffic, and they answer different questions:

| Where | Tool | Sees | Misses |
| --- | --- | --- | --- |
| **Over the air** | A sniffer radio | Everything on the air, including advertising, connection setup and pairing; timing and link-layer details | Plaintext of an encrypted LESC connection |
| **On one end** | The phone's HCI snoop log, or `btmon` on a Linux host | Plaintext ATT traffic of that end's own connections, above the encryption | Other devices' traffic; link-layer details |

An assessment usually needs both: the air capture to see how the devices pair and what anyone nearby could observe, and the end-point log to see what the application actually sends.

## Sniffers

| Sniffer | Hardware | Strengths | Limits |
| --- | --- | --- | --- |
| **nRF Sniffer for Bluetooth LE** | nRF52840 Dongle or DK | Cheap, Wireshark integration, follows one device's connection, 1M, 2M and Coded on the nRF52840 | Follows one connection at a time; must see CONNECT_IND |
| **Sniffle** | TI CC1352 or CC26x2 boards | All PHYs, extended advertising, good connection following, can also scan and act as a central | Needs specific boards |
| **Ubertooth One** | Ubertooth | The classic open hardware sniffer | Old; LE 1M only |
| **Commercial analysers** (Ellisys, Teledyne LeCroy) | Wideband receivers | Capture every channel at once; decryption with keys | Expensive |
| **SDR** | Wideband SDR | Advertising and spectrum views | Hopping connections are hard to follow |

Single-radio sniffers follow a connection by hopping with it, which is why the rule from [The radio and the link layer](lesson:bluetooth-low-energy/radio-and-link-layer) applies: start the sniffer, pick the target in its device list, and **then** connect from the app.

::figure[The phases of a BLE connection as an over-the-air sniffer sees them. Everything before encryption is readable by anyone in range; after LESC encryption starts, only an end-point log shows plaintext.]{src="./capture-timeline.svg" alt="Five boxes in sequence. Advertising: ADV_IND and SCAN_REQ/RSP, readable by anyone. Connect: CONNECT_IND with the access address and hopping, where the sniffer locks on. Discovery: ATT services and characteristics, readable until encrypted. Pairing: SMP features then keys, which shows the method. Encrypted: LL_ENC_REQ then ciphertext, unreadable with LESC. A note says to start the sniffer before connecting, and to see plaintext of an encrypted LESC link, log it where it's decrypted: the phone's HCI snoop log or the host's btmon, which record traffic above the encryption."}

### Reading a capture in Wireshark

| Filter | Shows |
| --- | --- |
| `btle.advertising_address == c8:2e:47:11:22:33` | One device's advertising |
| `btle.advertising_header.pdu_type == 0x05` | CONNECT_IND packets |
| `btsmp` | Pairing (Security Manager) packets |
| `btsmp.sc_flag == 1` | Pairing requests with LE Secure Connections set |
| `btatt` | All attribute protocol traffic |
| `btatt.opcode in {0x12 0x52}` | Writes, with and without response |
| `btatt.opcode == 0x1b` | Notifications |
| `btle.control_opcode == 0x03` | LL_ENC_REQ: encryption starting |

Expanding a Pairing Request shows the IO capability, the AuthReq flags (bonding, MITM, SC, keypress) and the key sizes: everything needed to place the device in the table from [Pairing and bonding](lesson:bluetooth-low-energy/pairing-and-bonding).

### Plaintext from the phone

**Android's Bluetooth HCI snoop log** (Developer options → Enable Bluetooth HCI snoop log) records every HCI packet the phone's Bluetooth stack exchanges with its controller, which is above the link-layer encryption. After using the device's app, take a bug report (or pull the log, depending on the Android version) and open the `btsnoop_hci.log` in Wireshark: every ATT read, write and notification appears in plaintext. On Linux, `btmon` does the same for the host's own connections.

This is the quickest way to understand a vendor's command protocol on a device you own: perform each action in the app, note the time, and match it to the writes in the log.

## A test plan for a BLE device

Use it on a device you own or are authorised to assess, as part of the method in [Assessing a device end to end](path:assessing-a-device).

| Area | Test | How | Finding if |
| --- | --- | --- | --- |
| Advertising | What's broadcast | Raw advertisements and scan responses over time | Names, serials, state or versions leak; fixed address on a carried device |
| GATT without pairing | What an unpaired client can do | Enumerate and try every operation from a laptop | Sensitive reads or writes succeed |
| Pairing | Method and version | Air capture of the pairing | Legacy pairing; Just Works with nothing else protecting sensitive operations |
| Pairing | Passkey and policy | Pair repeatedly; pair outside pairing mode | Fixed passkey; anyone can pair at any time |
| Application protocol | Authentication | HCI log plus the app's code | Commands accepted without proof of a key; secrets derived from public data (the address, the name) |
| Application protocol | Replay | Re-send a logged command from a script to your own device later | The device accepts it again |
| Application protocol | Integrity | Change a field in a logged command | The device accepts modified commands |
| Updates | DFU access and signing | Enumerate DFU; read the update process | Unsigned images accepted, or DFU entered without authentication |
| Availability | Connection handling | Hold a connection open from a test client | The device accepts only one connection and the owner is locked out |
| Proximity features | Relay resistance | Review the design: does "near" rely on signal strength alone? | Proximity unlock that a relay could extend |
| Stack | Versions | Device Information service, firmware, vendor notes | A Bluetooth stack with known, unpatched advisories |

The **replay test** is often decisive. If a script on a laptop can send the bytes logged from yesterday's unlock and the lock opens again, the device trusts the message rather than the sender. Good designs include a fresh challenge from the device, a counter or a timestamp, and a MAC with a per-user key.

### Proximity and relays

Features that unlock "when your phone is near" are a special case. Researchers have repeatedly shown that relaying BLE traffic between a distant phone and the target can make them appear close; signal strength alone isn't a distance measurement. Designs that need real proximity use **distance bounding**, such as UWB ranging with secure timestamps, or require a user action. Record proximity features in the assessment and check what they rely on.

## Common findings and ratings

| Finding | Typical severity | Why |
| --- | --- | --- |
| Sensitive commands (unlock, disarm, configure) accepted without pairing or application authentication | Critical | Anyone in range can perform them |
| Replayable commands | High | One capture gives permanent control |
| Legacy pairing on a device carrying sensitive data | High | Anyone who captured pairing can decrypt |
| Anyone can pair at any time | High | No physical control over who becomes trusted |
| Unsigned or unauthenticated DFU | High | Firmware can be replaced |
| Fixed passkey | Medium | Weak against an active attacker |
| State or personal data in advertising | Medium | Privacy and physical security |
| Fixed address on a wearable | Low to medium | Tracking |

## What good looks like

- Advertising that carries nothing personal or stateful, from a resolvable private address.
- LESC with Numeric Comparison, OOB or fresh passkeys; pairing only in an explicit pairing mode.
- Sensitive characteristics at security level 4, **and** an application protocol with mutual authentication, per-user keys and replay protection.
- Signed firmware updates with rollback protection, started only by an authenticated user.
- An up-to-date Bluetooth stack, and a documented process for patches.

## Going further

- **Nordic's nRF Sniffer for Bluetooth LE** user guide, and **Sniffle** on GitHub.
- **Wireshark's Bluetooth display filter reference** (`btle`, `btsmp`, `btatt`).
- **OWASP's IoT Security Testing Guide** sections on Bluetooth.
- Conference research on BLE relay attacks and smart-lock assessments shows these findings in real products.

## Recap

- Over-the-air sniffers show advertising, connection setup and pairing; end-point HCI logs show plaintext ATT above encryption. Use both.
- Start the sniffer before connecting, so it catches CONNECT_IND and the pairing.
- Wireshark filters (`btsmp`, `btatt`, opcodes) find the pairing method and every read, write and notification quickly.
- Test advertising, unpaired GATT access, pairing method and policy, the application protocol's authentication, replay and integrity, DFU, connection handling, proximity features and stack versions.
- The decisive questions: can an unauthenticated client act, and does a captured command work twice?
