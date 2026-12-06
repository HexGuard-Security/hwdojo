---
title: Sub-GHz remotes, sensors and LoRa
summary: How simple sub-GHz devices encode their messages, why fixed codes can be replayed, how rolling codes try to stop it, and what LoRa adds for long range.
minutes: 8
status: draft
---
## The quiet bands

Below 1 GHz you'll find garage doors, car key fobs, wireless doorbells, weather stations, alarm sensors, smart meters and many industrial links. These devices send short bursts, often only when something happens, and many are very simple.

## Reading a simple transmission

A typical cheap remote sends an on-off-keyed burst, repeated several times while the button is held. Captured with an SDR and demodulated, it looks like a train of pulses:

```
▁▁█▁███▁█▁███▁███▁█▁█▁███▁...
```

Short and long pulses encode 0 and 1. Decoded, the message often has a fixed structure: a **preamble** to wake the receiver, a **device ID**, a **button code**, sometimes a **checksum**. Comparing captures from two buttons on the same remote shows which bits are which.

## Fixed codes and replay

If the same button always sends the same bits, the system uses a **fixed code**. Anyone who records it once can play it back. Many doorbells, cheap alarm sensors and older gates still work this way. For a sensor, replay means a fake "door closed" message; for a gate, it means opening it.

## Rolling codes

Better remotes use a **rolling code**: each press sends a different value, generated from a counter and a shared secret. The receiver accepts only values ahead of the last one it saw, within a window. Replaying an old capture fails.

Rolling codes have their own weaknesses:

- **Jam and capture.** Jam the receiver while recording the first press, so the owner presses again; jam and record the second, then replay the first. The attacker keeps an unused, valid code. (Jamming is illegal almost everywhere; this is why systems add timeouts.)
- **Weak or shared secrets.** Some older schemes used a manufacturer key shared across all devices, so recovering it from one unit broke the rest.
- **Resynchronisation features** that accept a code far out of the window.

## LoRa and LPWAN

**LoRa** is a sub-GHz modulation built for distance: kilometres, at very low data rates and power. It uses *chirps*, signals that sweep across the bandwidth, which survive noise well. **LoRaWAN** is the network protocol on top, connecting sensors to gateways and on to a network server.

What to look at in LoRaWAN devices:

- **Keys provisioned at the factory**, stored on the device. Read them from flash or an [EEPROM](term:eeprom) and you can impersonate the device.
- **Activation by personalisation (ABP)**, where keys and counters are fixed rather than negotiated, making counter resets and replay easier.
- **Debug consoles** on the board that print or set keys.

## Recap

- Sub-GHz devices send short bursts with a preamble, an ID, a command and maybe a checksum.
- Fixed codes can be recorded and replayed.
- Rolling codes stop simple replay, but jam-and-capture, shared secrets and loose resynchronisation weaken them.
- LoRa trades data rate for range; LoRaWAN devices are only as safe as the keys stored on them.
