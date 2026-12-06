---
title: Keys and secure storage
summary: Where devices keep their keys, from constants in flash to secure elements, why the location matters, and how keys leak anyway.
minutes: 9
status: draft
---
## Every defence rests on a key

Secure boot needs a public key it can trust. Encrypted firmware needs a decryption key. A device that talks to its cloud needs a credential. Find the key and the defence it protects usually falls with it. Where the device keeps it is the question.

## From weakest to strongest

**A constant in the firmware.** The key is compiled into the image. Anyone who reads the flash has it, and because every unit runs the same image, one key opens every device in the product line. Search a dump with `strings`, entropy analysis, or by looking for the code that calls the crypto routine and following its key argument.

**A per-device value in flash or EEPROM.** Better: each unit has its own key, written during manufacturing. Reading one device's storage compromises only that device. Still readable by anyone who can read the chip.

**Fuses or one-time-programmable memory.** Keys burned into the chip and, on good designs, readable only by the crypto engine, not by software or debug. The firmware asks the engine to encrypt or sign with key slot 0; it never sees the key.

**A secure element or TPM.** A separate chip built to hold keys and resist physical attack: shields, sensors, glitch detectors. The key is generated inside and never leaves. The main processor sends it data to sign. Many boards with a small 8-pin chip near the processor that isn't flash have one; the [datasheet](term:datasheet) for the marking will tell you.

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

## Recap

- The key's location decides how hard it is to take: firmware constant, per-device storage, fuses or OTP, secure element.
- The best storage never lets software see the key at all.
- Keys leak through RAM copies, unprotected buses, keys shared between units, factory leftovers and side channels.
