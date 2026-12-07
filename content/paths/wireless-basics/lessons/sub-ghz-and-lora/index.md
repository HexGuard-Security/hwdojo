---
title: Sub-GHz remotes, sensors and LoRa
summary: How simple sub-GHz devices encode their messages, why fixed codes can be replayed, how rolling codes try to stop it, and what LoRa adds for long range.
minutes: 15
status: draft
---
## The quiet bands

Below 1 GHz you'll find garage doors, car key fobs, wireless doorbells, weather stations, alarm sensors, smart meters and many industrial links. These devices send short bursts, often only when something happens, and many are very simple.

## Reading a simple transmission

A typical cheap remote sends an on-off-keyed burst, repeated several times while the button is held. Captured with an SDR and demodulated, it looks like a train of pulses:

```
▁▁█▁███▁█▁███▁███▁█▁█▁███▁...
```

Short and long pulses encode 0 and 1. There are a few common ways to do it:

| Encoding | How a bit is sent | Recognise it by |
| --- | --- | --- |
| Pulse-width (PWM) | A short high then long low for 0; long high then short low for 1 | Every bit takes the same time; pulse widths in two sizes |
| Pulse-position / pulse-distance | Equal pulses; the gap after each sets the bit | Pulses all the same width, gaps in two sizes |
| Manchester | A transition in the middle of every bit: low-to-high for one value, high-to-low for the other | Never more than two bit-times without a change |
| NRZ (with FSK) | The frequency simply stays high or low for each bit | Needs a known bit rate, often after a 1010… preamble |

Universal Radio Hacker and similar tools detect the encoding and bit rate automatically from a recording, then show the bits side by side for comparison. Decoded, the message often has a fixed structure: a **preamble** to wake the receiver, a **device ID**, a **button code**, sometimes a **checksum**. Comparing captures from two buttons on the same remote shows which bits are which.

## A worked example: your own doorbell

A wireless doorbell's button (your own, on your own premises) transmits at 433.92 MHz. With a receive-only SDR and URH:

1. Record while pressing the button three times, and again while holding it.
2. URH shows OOK bursts, each repeated about ten times per press, with pulse widths of roughly 350 µs and 1050 µs: pulse-width encoding.
3. Decoded, every press gives the same 25 bits:

```
1010 1100 0111 0010 1101   0001   1
└──────── 20-bit ID ─────┘ tune   stop bit
```

4. A second button from the same kit differs only in its first 20 bits: those are the transmitter's ID. Changing the tune setting changes the four bits after it; the final bit is a stop bit.

The same bits on every press means a **fixed code**: a finding if this were an alarm sensor or a gate, and normal for a doorbell. You learned that without transmitting anything.

## Fixed codes and replay

If the same button always sends the same bits, the system uses a **fixed code**. Anyone who records it once can play it back. Many doorbells, cheap alarm sensors and older gates still work this way. For a sensor, replay means a fake "door closed" message; for a gate, it means opening it.

## Rolling codes

Better remotes use a **rolling code**: each press sends a different value, generated from a counter and a shared secret. The receiver accepts only values ahead of the last one it saw, within a window. Replaying an old capture fails.

Rolling codes have their own weaknesses:

- **Jam and capture.** Jam the receiver while recording the first press, so the owner presses again; jam and record the second, then replay the first. The attacker keeps an unused, valid code. (Jamming is illegal almost everywhere; this is why systems add timeouts.)
- **Weak or shared secrets.** Some older schemes used a manufacturer key shared across all devices, so recovering it from one unit broke the rest.
- **Resynchronisation features** that accept a code far out of the window.

## How good designs avoid it

- **Rolling codes from a counter and a per-device key**, using a standard cipher (AES) rather than a proprietary one.
- **Challenge-response** where the receiver can talk back: it sends a random challenge, and the remote must answer with a value computed from it, so nothing recorded earlier is valid.
- **Short validity windows** and **timeouts**, so a held code expires.
- **Jamming detection** in receivers that report interference.
- For sensors in alarms, **supervision**: the panel expects regular check-ins and raises an alarm when they stop.

## LoRa and LPWAN

**LoRa** is a sub-GHz modulation built for distance: kilometres, at very low data rates and power. It uses *chirps*, signals that sweep across the bandwidth, which survive noise well. **LoRaWAN** is the network protocol on top, connecting sensors to gateways and on to a network server.

LoRaWAN is one of several **low-power wide-area networks** (LPWAN):

| Network | Band | Range | Security model |
| --- | --- | --- | --- |
| LoRaWAN | Sub-GHz licence-free (868 / 915 MHz) | Kilometres | AES-128 session keys derived at join |
| Sigfox | Sub-GHz licence-free | Kilometres | Per-device key, very small messages |
| Wireless M-Bus | 868 MHz in Europe | Hundreds of metres | Used by water, heat and gas meters; AES optional, often per-meter keys |
| NB-IoT, LTE-M | Licensed cellular bands | Like a phone | SIM-based authentication by the operator |

In LoRaWAN, each device has a **DevEUI** (its unique ID) and joins in one of two ways:

| Mode | How keys are set | What to check |
| --- | --- | --- |
| OTAA (over-the-air activation) | The device holds a root **AppKey**; a join exchange derives fresh session keys (NwkSKey, AppSKey) each time | Is the AppKey unique per device, and stored securely? |
| ABP (activation by personalisation) | Session keys and the device address are written at the factory and never change | Are frame counters kept across resets? If not, old messages can be accepted again |

Messages carry a **frame counter**; the network rejects counters it has already seen. A device that resets its counter on reboot (common with ABP) either stops working or forces the network to relax that check, which weakens replay protection.

What to look at in LoRaWAN devices:

- **Keys provisioned at the factory**, stored on the device. Read them from flash or an [EEPROM](term:eeprom) and you can impersonate the device.
- **Activation by personalisation (ABP)**, where keys and counters are fixed rather than negotiated, making counter resets and replay easier.
- **Debug consoles** on the board that print or set keys.

## Going further

- Run `rtl_433` for an hour near home and list what it decodes: weather sensors, tyre pressure monitors, meters. Notice how few are encrypted.
- Read the LoRaWAN specification's security section for the join procedure and key derivation.

## Recap

- Sub-GHz devices send short bursts with a preamble, an ID, a command and maybe a checksum.
- Fixed codes can be recorded and replayed.
- Rolling codes stop simple replay, but jam-and-capture, shared secrets and loose resynchronisation weaken them.
- LoRa trades data rate for range; LoRaWAN devices are only as safe as the keys stored on them.
- Pulse-width, pulse-position, Manchester and NRZ encodings carry the bits; tools detect them from a recording.
- OTAA derives session keys at each join; ABP fixes them, and counter resets weaken replay protection.
