---
title: Tamper evidence and tamper response
summary: The difference between showing that a device was opened and reacting when it is, the mechanisms used for each, and how they're defeated.
minutes: 8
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

## Recap

- Resistance slows attackers, evidence shows they were there, response destroys what they wanted.
- Labels, seals, clips and potting show tampering only if someone checks.
- Switches, meshes, sensors and a battery let a device wipe its keys when attacked.
- Attackers keep the power on, find gaps, defeat sensors, and go after what the response doesn't cover.
