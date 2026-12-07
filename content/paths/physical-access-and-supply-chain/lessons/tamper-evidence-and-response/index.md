---
title: Tamper evidence and tamper response
summary: The difference between showing that a device was opened and reacting when it is, the mechanisms used for each, and how they're defeated.
minutes: 12
status: draft
---
## Three different goals

- **Tamper resistance** makes opening the device hard: strong cases, one-way screws, potting compound poured over the board.
- **Tamper evidence** makes opening the device *visible*: seals, labels and cases that can't be closed again without leaving a mark.
- **Tamper response** makes the device *react* to being opened: it erases its keys or stops working.

Most consumer devices have little of any. Payment terminals, hardware security modules and some meters have all three.

## Tamper evidence

Common mechanisms:

- **Void labels** that leave a pattern when peeled.
- **Seals** over screws, or numbered seals whose numbers are recorded.
- **Snap-fit cases** that break their clips when opened.
- **Glue and potting**: an epoxy fill that has to be dug out.

They only work if someone checks. A seal that nobody inspects proves nothing. And skilled attackers can lift labels with heat or solvents, buy matching replacement seals, or open the device from a side nobody looks at.

## Tamper response

A device that reacts needs to sense the intrusion and have power to act on it, even when unplugged:

- **Switches** that open when the case is removed.
- **Mesh layers:** fine conductive traces wrapped around the secure area or printed into the board. Cutting or drilling through them breaks a circuit.
- **Light sensors** inside a sealed enclosure.
- **Environmental sensors** for temperature, voltage or clock out of range, which catch freezing (to slow data loss from RAM) and glitching.
- **A battery** that keeps the monitoring circuit alive, and keys held in battery-backed RAM so that cutting power, or a detected attack, erases them instantly.

The response is usually to **zeroise**: wipe the keys, so that whatever an attacker reads afterwards is useless.

## How tamper response is attacked

- **Keep the battery powered** while working around the sensors.
- **Find the gap**: a connector, a vent or a part of the board outside the mesh.
- **Defeat the sensor**: hold a switch closed, bridge a mesh trace before cutting it, cover a light sensor.
- **Attack the parts not protected**: often the keys are protected but the firmware and other data aren't.
- **Trigger it on purpose** to cause denial of service: a device that bricks itself is also a target.

## Standards that set the bar

| Standard | Physical security requirement |
| --- | --- |
| FIPS 140-3 level 1 | Production-grade components; no specific physical protection |
| FIPS 140-3 level 2 | Tamper evidence: coatings, seals or locks that show opening |
| FIPS 140-3 level 3 | Tamper resistance and response for removable covers and doors; zeroisation on detection |
| FIPS 140-3 level 4 | A complete protective envelope that detects penetration from any direction, plus environmental failure protection |
| PCI PTS POI | Payment terminals: tamper detection and response for the secure area, with lab testing of attack costs |

A product claiming a level should have the certificate to show it; a level on a datasheet without a certificate is a claim, not evidence.

## Inspecting a device for tampering

When checking a device that may have been opened, compare against a known-good unit or the vendor's photos:

| Check | Look for |
| --- | --- |
| Seals and labels | Residue, lifted edges, misaligned patterns, serial numbers that don't match records |
| Screws | Scratched heads, missing thread-lock, different screw types |
| Case seams and clips | Stress marks, broken or reglued clips, tool marks |
| Inside (if allowed) | Flux residue, rework, extra wires, parts that differ from a reference unit |
| Behaviour | Tamper or error codes in logs, a device that lost its keys and needs re-provisioning |

Record what you find with photos, as in [Keeping evidence](lesson:assessing-a-device/keeping-evidence).

## What good looks like

- Tamper evidence that's **actually inspected**: procedures, numbered seals and records.
- Tamper response that **covers what matters**: keys in battery-backed or protected memory, zeroised on any detection, with the firmware itself protected by secure boot rather than secrecy.
- Sensors for **environmental attacks** (voltage, clock, temperature) as well as opening.
- A response that **fails safe** without becoming an easy denial-of-service: logging and alerting, not just bricking.

## Recap

- Resistance slows attackers, evidence shows they were there, response destroys what they wanted.
- Labels, seals, clips and potting show tampering only if someone checks.
- Switches, meshes, sensors and a battery let a device wipe its keys when attacked.
- Attackers keep the power on, find gaps, defeat sensors, and go after what the response doesn't cover.
- FIPS 140-3 levels 2–4 and PCI PTS set physical security requirements; ask for the certificate.
- Inspect seals, screws, seams, the inside and logs against a known-good unit, and record it.
