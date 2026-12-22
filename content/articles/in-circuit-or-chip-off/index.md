---
title: "Two matching flash reads. Is the backup complete?"
summary: "Two matching files can still be half the expected size. Work through a repair ticket before deciding whether to remove the chip."
status: draft
cover: ./cover.svg
coverAlt: Two ways to read an 8-pin flash chip. Left, a test clip on the chip while it stays on the board. Right, the chip removed and seated in an adapter on its own.
related:
  - lesson:wired-interfaces/spi-flash
  - term:back-powering
  - term:chip-off
  - term:soic-clip
  - term:flashrom
---
A repair lab has one working classroom controller and three days before the next class. Its owner wants a verified backup before approving a repair. A technician comes back with two files. Both read operations reported success. The files match byte for byte.

Then someone opens the service manual. The board carries a 128 Mbit flash part. Each file is exactly 8,388,608 bytes.

Should the technician take the chip off the board?

## Start with the units

The part on this fictional ticket stores 128 megabits, with the capacity expressed in binary multiples as in the flash family's data sheet. Each byte holds eight bits. The full main array therefore holds 16 MiB, or 16,777,216 bytes. Each file accounts for **half** the expected capacity.

| Evidence | What it establishes |
| --- | --- |
| The files match | The lab reproduced the same bytes twice. |
| Each file is 8 MiB | Each file contains 8 MiB of data. |
| The main array holds 16 MiB | A complete, uncompressed copy of that array needs 16 MiB. |
| The job calls for a full backup | The current evidence falls short of the request. |

The missing detail is the scope of the export. An 8 MiB file could be a perfectly good backup of one partition. It could also be an incomplete backup of the main array. A third identical file would leave that question open.

The [Winbond serial flash selection guide](https://www.winbond.com/export/sites/winbond/product/files/SerialFlashProductSelectionGuide012517.pdf) illustrates why the full part number matters. Similar family names span several densities, packages and supply requirements. Use the exact part and board revision when looking up the service information.

## What the two methods change

An **in-circuit** read leaves the memory soldered to the board. A service fixture can be a good fit when the manufacturer has documented that arrangement. The other electronics remain connected, which means the board's power distribution and shared signals still matter. A compatible-looking clip tells you about mechanical fit alone.

A **chip-off** read places the removed part in a separate fixture. That removes the rest of the board from the measurement. It also turns a backup request into a rework job. The lab becomes responsible for the chip, the pads beneath it and the condition of the board after reassembly.

For a one-of-a-kind controller, the second method has a substantial cost even if the lab owns every tool it needs. The owner may be willing to postpone the repair rather than risk losing the only device that runs the class.

## Three decisions for a repair desk

**The service procedure covers this exact revision.** Ask for the fixture profile, the export range and the log from the approved process. Determine whether the file contains a partition, the entire main array or a packaged export. Compare like with like.

**The board behaves unexpectedly during service.** Stop and record the observation. A power indicator coming on unexpectedly is a reason to suspend the job. Shared supply rails can energise other circuitry. A qualified technician needs to review the board documentation and the approved setup before continuing.

**An isolated measurement is genuinely required.** Put the reason in writing. Ask whether the owner has authorised removal, whether a spare is available and what functional checks the lab will run afterward. If nobody can answer those questions, leave the board intact.

## The detail that changed the ticket

In our classroom example the export log says “Application slot A, 8 MiB.” Both files are the size the profile promised. Removing the chip would have introduced physical risk to resolve a misunderstanding about a menu selection.

The lab revises the handover note.

> Controller C, revision 2. Two matching 8 MiB copies of application slot A. The owner requested the full 16 MiB main array. That request remains open. No component was removed.

## What counts as finished?

For a backup job, agree on the acceptance test before the equipment comes out. Record the exact unit, the requested region, expected byte count, observed byte count and the result of an independent comparison. Keep any private device data under the owner's handling rules.

If the owner needs a recovery guarantee, put a restore rehearsal on a suitable spare in the work order. A repeatable read answers one question. A successful recovery on the spare answers the question the classroom actually cares about.
