---
title: Supply-chain attacks and counterfeit parts
summary: How devices and components can be changed on their way from the factory to the owner, the difference between malicious and merely fake parts, and what each costs.
minutes: 13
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

### Checking a part

| Check | How | What a counterfeit shows |
| --- | --- | --- |
| Marking quality | Magnifier, raking light | Blurred or inconsistent fonts, a sanded or "blacktopped" surface, a logo that differs from the maker's |
| Date and lot codes | Compare with the maker's format | Codes that don't exist, a date after the part was discontinued, identical codes on parts from different lots |
| Package details | Compare with the datasheet drawing | Wrong dimensions, moulding marks, pin 1 indicator in the wrong place |
| Leads and pads | Magnifier | Old solder, oxidation, straightened bent leads (signs of salvage) |
| Electrical identity | Read the JEDEC ID, the debug port IDCODE or the device ID register | An ID for a different or older part |
| Behaviour | Run the part's features | Missing features, different timing, a "secure" chip without its security functions |

Buying from **authorised distributors** (listed on the manufacturer's site) removes most of this risk; broker and marketplace parts carry most of it.

## Firmware and updates are part of the supply chain

Software that ships on the device, and every update after, is supply chain too:

| Risk | Example | Control |
| --- | --- | --- |
| Third-party code | An SDK, library or module firmware from another vendor with its own bugs or backdoors | A software bill of materials (SBOM), vendor assessment, updates for third-party parts |
| Factory programming | A station that loads a modified image, or leaves debug open | Signed images verified at boot; locked debug before units leave the line |
| Build systems | A compromised build server producing signed but malicious firmware | Protected signing keys, reproducible builds, separation of build and signing |
| Update infrastructure | A compromised update server or signing key | Offline signing keys in hardware security modules; devices verify signatures, not just HTTPS |

## Frameworks

Organisations manage these risks with established guidance, such as NIST SP 800-161 (supply-chain risk management), the SAE AS5553 and AS6081 standards for counterfeit electronic parts, and SBOM and hardware bill of materials (HBOM) practices. For an assessment, the useful questions are simple: where did each important part come from, who programmed the device, and how would anyone know if either had changed?

## What makes supply-chain attacks hard to stop

- The owner has no reference to compare against.
- The attacker can target one shipment, not every unit.
- Firmware checks don't help if the attacker changed the hardware that runs them, or the keys at the factory.

## Recap

- Hardware can be changed at the component maker, the assembler, the programmer, in transit, through returns, or by updates.
- Counterfeit parts are far more common than targeted implants and cause both reliability and security problems.
- Signs of counterfeits include reworked markings, odd date codes, signs of previous soldering and unexpected IDs.
- Supply-chain attacks are hard to catch because there's no reference and they can be narrowly targeted.
- Check markings, codes, packages, leads, electrical IDs and behaviour; buy from authorised distributors.
- Firmware, factory programming, build systems and update servers are part of the supply chain; signing and SBOMs control them.
