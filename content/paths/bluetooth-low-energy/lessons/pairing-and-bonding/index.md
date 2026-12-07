---
title: Pairing and bonding
summary: What happens during BLE pairing, how the devices' input and output capabilities choose Just Works, Passkey, Numeric Comparison or out-of-band, why legacy pairing falls to anyone who captured it, what LE Secure Connections fixes and doesn't, bonding and privacy keys, and the device-side mistakes that undo it all.
minutes: 25
status: draft
---
## Encryption is only as good as the pairing

BLE links can be encrypted with AES-CCM, and once they are, a sniffer sees ciphertext. But the key comes from **pairing**, and pairing comes in several flavours with very different strengths. Two devices can both say "encrypted" while one is safe against an attacker in the room and the other is readable by anyone who recorded the first connection. Knowing which one you're looking at is the core of a BLE security assessment.

## The three phases

| Phase | What happens | What you'd see in a capture |
| --- | --- | --- |
| **1. Feature exchange** | Pairing Request and Pairing Response: each side's **IO capabilities**, whether it has out-of-band data, and its requirements (bonding, MITM protection, Secure Connections) | Plain text: tells you exactly which method they'll use |
| **2. Key generation** | Legacy: a temporary key (TK) and a short-term key (STK). **LE Secure Connections (LESC)**: an elliptic-curve Diffie-Hellman exchange (P-256) and a long-term key (LTK) | Legacy: confirm and random values that let an observer recover the key. LESC: public keys and confirm values that don't |
| **3. Key distribution** | Over the now-encrypted link: the LTK (legacy), the **IRK** for private addresses, a CSRK for signing, the identity address | Encrypted |

**Bonding** means keeping those keys afterwards, so the devices can re-encrypt instantly next time without pairing again.

## How the method is chosen

Each device declares one of five IO capabilities: **NoInputNoOutput**, **DisplayOnly**, **DisplayYesNo**, **KeyboardOnly** or **KeyboardDisplay**. A phone is KeyboardDisplay. The combination picks the **association model**:

::figure[How a BLE device's input and output capabilities choose the pairing method when it pairs with a phone, and whether that method protects against an active man in the middle.]{src="./association-models.svg" alt="A table. A device with no input and no output uses Just Works in both legacy pairing and LE Secure Connections, which doesn't stop a man in the middle. Display only: passkey, the device shows and the phone types, in both; stops a man in the middle. Display plus yes/no: passkey in legacy, numeric comparison in LE Secure Connections; stops it. Keyboard only: passkey, the phone shows and the device types; stops it. Keyboard plus display: passkey in legacy, numeric comparison in LE Secure Connections; stops it. A note says legacy pairing of any kind can be cracked from a capture of the pairing itself; LE Secure Connections stops passive eavesdroppers in every method, but only passkey, numeric comparison and out-of-band pairing stop an active man in the middle."}

| Model | The user… | Protects against a passive eavesdropper? | Against an active MITM? |
| --- | --- | --- | --- |
| **Just Works** | Does nothing | Only with LESC | No |
| **Passkey Entry** | Types a 6-digit number shown on the other device | Only with LESC | Yes, if the passkey is fresh each time |
| **Numeric Comparison** (LESC only) | Confirms both devices show the same 6-digit number | Yes | Yes |
| **Out of band (OOB)** | Taps NFC, scans a QR code, or similar | Yes (with LESC) | Yes, if the OOB channel is secure |

Most small IoT devices have no screen and no keyboard, so they use **Just Works**. That's not automatically a vulnerability (many protect commands at the application layer instead), but it means the BLE link alone doesn't prove who's connecting.

## Legacy pairing: crackable from a capture

Before Bluetooth 4.2, all BLE pairing was **legacy pairing**. Its temporary key is:

- **0** for Just Works;
- **the 6-digit passkey** (at most 999,999) for Passkey Entry.

Everything else in the key derivation is sent in clear during the pairing. So anyone who **captured the pairing exchange** can try every possible TK, find the one consistent with the confirm values, derive the STK and then the LTK, and decrypt that connection and every later one using the same bond. Public tools have done this since 2013, in seconds. The only legacy method that resists it is OOB with a good secret.

The practical consequence: **if a capture shows legacy pairing, treat the link as unencrypted** for anyone who could have been listening when it paired.

## LE Secure Connections

Bluetooth 4.2 introduced **LESC**: each side generates an elliptic-curve key pair and they agree a secret with ECDH, which an eavesdropper can't compute. Then:

- **Passive eavesdropping is defeated in every association model**, including Just Works.
- **Active MITM** (an attacker relaying between the two devices during pairing) is defeated only by Numeric Comparison, Passkey Entry or OOB, where the user's check binds the exchange.

You can tell LESC from legacy in a capture: the Pairing Request's AuthReq field has the **SC** bit set on both sides, and the exchange includes Pairing Public Key packets.

### The passkey trap

Passkey Entry with LESC is strong, **if the passkey is random for each pairing**. Many devices print a **fixed passkey** on a label or use `000000` or `123456`. The LESC passkey protocol confirms the passkey one bit per round, so an attacker who sits in the middle of one pairing attempt can learn a static passkey and reuse it forever. A fixed passkey is better than Just Works against a passive observer but gives far less than the user expects.

## Security levels

Devices state their requirements as **LE Security Mode 1** levels:

| Level | Meaning | Achieved by |
| --- | --- | --- |
| 1 | No security | No pairing |
| 2 | Encrypted, unauthenticated | Just Works |
| 3 | Encrypted, authenticated | Legacy Passkey or OOB |
| 4 | Encrypted, authenticated, LESC with a 128-bit key | LESC with Numeric Comparison, Passkey or OOB |

A device can set **Secure Connections Only** mode to refuse anything below level 4. Characteristics can require a level: that's what the ATT errors 0x05 (insufficient authentication) and 0x0F (insufficient encryption) in [GATT in depth](lesson:bluetooth-low-energy/gatt-in-depth) are enforcing.

## Bonding, privacy and re-pairing

| Key | Purpose | If it leaks |
| --- | --- | --- |
| **LTK** | Re-encrypts the link on reconnection | The attacker decrypts future traffic, or impersonates a bonded device |
| **IRK** | Resolves the other device's private addresses | The attacker can track that device despite its rotating addresses |
| **CSRK** | Signs data on unencrypted links | Signed writes can be forged |

Bonds live in each device's storage. On a device, that's flash: a firmware dump may contain the LTKs of every phone bonded to it, which is one reason [flash protection](path:embedded-security) matters even for small BLE products.

How a device handles **new pairings** matters as much as how it pairs:

| Policy | Risk |
| --- | --- |
| Accepts a new pairing at any time, from anyone | Anyone nearby can pair and then use whatever the bond allows |
| Accepts new pairings only in a pairing mode entered by a physical action (button, power cycle) | Pairing requires physical access or the owner's help |
| Replaces an existing bond silently when the same address re-pairs | An attacker spoofing a bonded phone's address can overwrite its keys |
| Rejects re-pairing from a bonded identity unless the user confirms | Bond hijacking is much harder |

## Known protocol attacks, briefly

Several published attacks target the pairing and key-agreement logic itself. In summary: **invalid curve attacks** (2018) against implementations that didn't validate the peer's ECDH public key; **KNOB** (2019), which forced short encryption keys (mainly classic Bluetooth, with a weaker LE variant); **BLURtooth** (2020), abusing cross-transport key derivation to overwrite keys; and **Method Confusion** (2020), which tricks each side into a different association model. All were fixed in specification updates and stack patches. The lesson for assessments: record the device's **Bluetooth stack and version**, and check it against published advisories.

## Assessing a device's pairing

| Check | How | Finding if |
| --- | --- | --- |
| Which association model is used | Capture or log the Pairing Request and Response | Just Works with no application-layer authentication protecting sensitive operations |
| Legacy or LESC | SC bit; public key packets | Legacy pairing |
| Fixed passkey | Pair twice; compare | Same passkey every time, or a printed default |
| When pairing is accepted | Try to pair at a random time | Anyone can pair, any time |
| Required security level per characteristic | Try operations before and after pairing | Sensitive operations at level 1 or 2 |
| Bond storage | Firmware dump, if in scope | LTKs stored unprotected in readable flash |

## What good looks like

- **LESC only**, with Numeric Comparison or OOB where the hardware allows, and a fresh passkey otherwise.
- **Pairing only in an explicit pairing mode**, entered physically, with a timeout.
- **Sensitive characteristics at security level 4**, or protected by an application-layer protocol with mutual authentication and replay protection.
- **Resolvable private addresses** on devices people carry.
- **Bonds stored in protected flash** or a secure element, and a way for owners to list and remove them.

## Going further

- **Bluetooth Core Specification**, Volume 3, Part H (Security Manager).
- **Mike Ryan, "Bluetooth: With Low Energy Comes Low Security"** (USENIX WOOT 2013), on cracking legacy pairing.
- **NIST SP 800-121 Rev. 2**, Guide to Bluetooth Security.
- Glossary: [BLE](term:ble).

## Recap

- Pairing exchanges features in clear, generates keys, then distributes them over the encrypted link; bonding keeps the keys.
- IO capabilities choose Just Works, Passkey Entry, Numeric Comparison (LESC only) or OOB.
- Legacy pairing can be cracked by anyone who captured it: treat it as unencrypted.
- LESC defeats passive eavesdropping in every model; only Numeric Comparison, a fresh passkey or OOB stop an active MITM.
- Fixed passkeys, pairing at any time and silent bond replacement undo good cryptography.
- Security levels 1–4 show what a characteristic requires; record the stack version and check advisories.
