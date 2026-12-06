---
title: Supply-chain attacks and counterfeit parts
summary: How devices and components can be changed on their way from the factory to the owner, the difference between malicious and merely fake parts, and what each costs.
minutes: 8
status: draft
---
## The device you receive isn't the device that was designed

Between a design and a delivered product, hardware passes through many hands: component makers, distributors, the contract manufacturer that assembles the board, the firm that programs the firmware, warehouses, couriers and resellers. A **supply-chain attack** changes the hardware or its firmware at one of those steps, so the owner receives something compromised from the start.

## Where it can happen

- **Components:** a chip that isn't what its marking says, or one with modified internals.
- **Assembly:** extra parts added, or different parts fitted, at the factory.
- **Programming:** a modified firmware image loaded during manufacture, or a debug port left open "for testing".
- **In transit:** a parcel intercepted, opened, changed and resealed.
- **Resale and returns:** a device bought, modified and returned to a shop to be sold again.
- **Updates:** firmware updates are part of the supply chain too; a compromised update server reaches every unit.

## Counterfeit parts

Most supply-chain problems aren't spies. They're **counterfeit components**: cheaper, older, failed or salvaged chips relabelled as something better. They cause:

- Reliability problems: parts that fail early, or at temperature.
- Security problems: a "secure" chip that's actually a cheaper part with no protection, or an older revision with a known bug.
- Lookalike clones of microcontrollers that behave slightly differently from the genuine part.

Tell-tale signs: markings that look sanded and reprinted, inconsistent fonts or logos, odd date codes, leads that show signs of previous soldering, and different behaviour such as an unexpected device ID when read over the [debug port](term:debug-probe) or a different [JEDEC ID](term:jedec-id) from a flash chip.

## What makes supply-chain attacks hard to stop

- The owner has no reference to compare against.
- The attacker can target one shipment, not every unit.
- Firmware checks don't help if the attacker changed the hardware that runs them, or the keys at the factory.

## Recap

- Hardware can be changed at the component maker, the assembler, the programmer, in transit, through returns, or by updates.
- Counterfeit parts are far more common than targeted implants and cause both reliability and security problems.
- Signs of counterfeits include reworked markings, odd date codes, signs of previous soldering and unexpected IDs.
- Supply-chain attacks are hard to catch because there's no reference and they can be narrowly targeted.
