---
title: Keys and secure storage
summary: Where devices keep their keys, from constants in flash to secure elements, why the location matters, and how keys leak anyway.
minutes: 15
status: draft
---
## Every defence rests on a key

Secure boot needs a public key it can trust. Encrypted firmware needs a decryption key. A device that talks to its cloud needs a credential. Find the key and the defence it protects usually falls with it. Where the device keeps it is the question.

## From weakest to strongest

**A constant in the firmware.** The key is compiled into the image. Anyone who reads the flash has it, and because every unit runs the same image, one key opens every device in the product line. Search a dump with `strings`, entropy analysis, or by looking for the code that calls the crypto routine and following its key argument.

**A per-device value in flash or EEPROM.** Better: each unit has its own key, written during manufacturing. Reading one device's storage compromises only that device. Still readable by anyone who can read the chip.

**Fuses or one-time-programmable memory.** Keys burned into the chip and, on good designs, readable only by the crypto engine, not by software or debug. The firmware asks the engine to encrypt or sign with key slot 0; it never sees the key.

**A secure element or TPM.** A separate chip built to hold keys and resist physical attack: shields, sensors, glitch detectors. The key is generated inside and never leaves. The main processor sends it data to sign. Many boards with a small 8-pin chip near the processor that isn't flash have one; the [datasheet](term:datasheet) for the marking will tell you.

Side by side:

| Storage | Same on every unit? | Readable by software? | Survives a chip read? | Typical cost |
| --- | --- | --- | --- | --- |
| Constant in firmware | Yes | Yes | No | Free |
| Per-device, in flash or EEPROM | No | Yes | No | Manufacturing step |
| Per-device, in flash, encrypted with a fused key | No | Only after decryption | Yes, if the fused key is protected | Chip feature |
| Fuses / OTP, readable by software | Varies | Yes | Depends on debug lock | Chip feature |
| Fuses / key slots usable only by the crypto engine | No | No | Yes | Chip feature |
| Secure element or TPM | No | No (operations only) | Yes | An extra chip |
| PUF (physically unclonable function) | No, derived from chip variations | No | Yes, nothing is stored | Chip feature |

## Key hierarchies

Well-designed devices rarely use one key for everything. A small **root key** (fused, or held in a secure element) derives purpose-specific keys with a key derivation function: one to encrypt stored settings, one to authenticate to the cloud, one per paired phone. Compromising one purpose key doesn't give the others, and the root key never needs to leave the hardware. When reading firmware, a call into a KDF (HKDF, a vendor `derive_key` service) with a fixed label string (`"storage"`, `"cloud-auth"`) is the sign of a hierarchy.

## Secure elements

| Part | Interface | Typical use |
| --- | --- | --- |
| Microchip ATECC608 | I2C | Device identity (ECDSA keys generated inside), cloud authentication, secure boot helper |
| NXP SE050 | I2C | Broad crypto support, IoT identity, secure storage |
| Infineon OPTIGA Trust M | I2C | Device identity, TLS client authentication |
| TPM 2.0 | SPI, I2C or LPC | Measured boot, key storage, attestation on Linux-class devices |

Better designs also **pair** the secure element with its host: the processor and secure element share a secret set at manufacture and encrypt their I2C traffic, so a logic analyzer on the bus sees nothing useful and a swapped-in chip doesn't work. On the ATECC608 this is the "IO protection key". When you assess one, check whether the traffic on its bus is readable.

## Flash encryption

Some chips encrypt external flash transparently with a key fused inside the chip (ESP32 flash encryption, STM32's on-the-fly decryption, i.MX's encrypted XIP). A chip read then gives ciphertext; the processor decrypts as it fetches. It's only as strong as the fused key's protection and the debug lock: if a debug port can read memory while the chip runs, it reads the **decrypted** view.

## How keys leak anyway

- **Copied into RAM.** A key stored safely in OTP is read into a RAM buffer for a software crypto library. Now a memory dump, an open debug port or an overflow that reads memory can take it.
- **The bus between chips.** A secure element that sends a session key to the processor over [I2C](term:i2c) or [SPI](term:spi) hands it to anyone with a [logic analyzer](term:logic-analyzer) on those wires. Look for encrypted, authenticated links between chips; many designs don't have them.
- **Shared across devices.** A "device key" that turns out to be the same in every unit, or derived from the serial number in a way the firmware reveals.
- **Debug and test leftovers.** Factory test commands that print keys, logs that include them, development keys never replaced in production.
- **Side channels.** Even a key that never leaves the chip affects how long and how much power each operation takes. That's the next Lesson.

## What to look for on a target

- High-entropy blobs of 16, 32 or 64 bytes in the firmware near crypto code.
- Unidentified small chips near the processor; look up their markings.
- Traffic on the bus to that chip during boot or pairing.
- Whether two units' dumps differ only in a few bytes: those bytes are often the per-device secrets.

## A worked example

Two units of the same smart plug, both read in full. Compare them byte by byte:

```
$ cmp -l plug1.bin plug2.bin | wc -l
70
$ cmp -l plug1.bin plug2.bin | awk '{printf "%x\n", $1-1}' | sort -u | head
3d000  …  3d005           ← 6 bytes: the MAC address
3d010  …  3d01f           ← 16 bytes
3e000  …  3e02f           ← 48 bytes
```

Everything else is identical, including any key compiled into the firmware: those are shared by every unit. The differing regions are per-device. Six bytes match the MAC address on the label; the 16 bytes at 0x3d010 sit next to code that calls the AES routine (a per-device storage key); the 48 bytes at 0x3e000 turn out to be a per-device cloud credential. Two findings follow: the per-device secrets are stored in plain flash, readable with a clip; and whatever is identical in both images (a TLS client key, say) is a shared secret.

## What good looks like

- Keys **generated inside** a secure element or the chip, never present in the firmware image or the factory's files longer than necessary.
- A **hierarchy** from a hardware-held root, with purpose-specific derived keys.
- **Per-device** identities for anything that authenticates to a service.
- **Encrypted, authenticated** buses to secure elements.
- Flash encryption backed by a protected fused key and a locked debug port.
- A plan for **revoking and rotating** keys when one leaks.

## Going further

- Read a secure element's datasheet summary to see the features available for a few dollars; it changes what you expect of a product.
- Compare two units of any cheap device you own: per-device data stands out immediately.

## Recap

- The key's location decides how hard it is to take: firmware constant, per-device storage, fuses or OTP, secure element.
- The best storage never lets software see the key at all.
- Keys leak through RAM copies, unprotected buses, keys shared between units, factory leftovers and side channels.
- Good designs derive purpose keys from a hardware-held root, pair secure elements with their host, and plan for revocation.
- Comparing two units' dumps separates shared secrets from per-device ones.
