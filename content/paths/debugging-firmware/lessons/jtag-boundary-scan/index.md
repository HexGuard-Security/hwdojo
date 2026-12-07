---
title: JTAG, IDCODEs and boundary scan
summary: How JTAG's TAP state machine, instruction and data registers and chains work, decoding an IDCODE to identify a chip, scanning a chain with OpenOCD, boundary scan's SAMPLE and EXTEST and the BSDL files that describe them, finding JTAG and SWD pins automatically, and why boundary scan can outlive a debug lock.
minutes: 25
status: draft
---
## More than a debug port

**JTAG** (IEEE 1149.1) was designed in the 1980s to test soldered boards, not to debug software. Debug arrived later, as extra instructions on the same port. That history explains why JTAG has features SWD lacks: a **chain** of chips on one port, an **IDCODE** that names each chip, and **boundary scan**, which reads and drives a chip's pins directly. All three are useful on an unknown board.

## The TAP

Each JTAG device has a **test access port (TAP)** with four (sometimes five) signals:

| Signal | Direction | Purpose |
| --- | --- | --- |
| **TCK** | In | Clock |
| **TMS** | In | Mode select: steers the TAP state machine |
| **TDI** | In | Data in |
| **TDO** | Out | Data out |
| TRST (optional) | In | Asynchronous TAP reset |

The TAP is a 16-state machine driven by TMS on each rising TCK edge. Five clocks with TMS high always reach **Test-Logic-Reset** from anywhere, which is how every tool starts. From there, two paths matter:

| Path | What it does |
| --- | --- |
| **IR scan** (Select-IR, Capture-IR, Shift-IR, Update-IR) | Shifts a new **instruction** into the instruction register |
| **DR scan** (Select-DR, Capture-DR, Shift-DR, Update-DR) | Shifts data through whichever **data register** the instruction selected |

### Instructions

| Instruction | Selects | Use |
| --- | --- | --- |
| **BYPASS** (all ones) | A 1-bit register | Passes data straight through, so other chips in the chain can be reached |
| **IDCODE** | 32-bit ID register | Identifies the chip; selected automatically after reset on chips that have it |
| **SAMPLE/PRELOAD** | Boundary scan register | Captures every pin's state without disturbing the chip |
| **EXTEST** | Boundary scan register | Drives the pins from the boundary register: the chip's own logic is disconnected from them |
| Vendor instructions | Debug access, flash programming | How ARM DAPs, ESP32 and others add debug over JTAG |

### Chains

Several devices can share one port: TDI goes into the first, its TDO into the second's TDI, and so on, back to the probe. Each TAP has its own instruction register length. After a reset every device with an IDCODE puts it in its data register, so shifting out 32 bits per device lists the chain. OpenOCD does this automatically:

```text
$ openocd -f interface/ftdi/tigard.cfg -c "transport select jtag" -c "adapter speed 100" -c init
Warn : AUTO auto0.tap - use "jtag newtap auto0 tap -irlen 4 -expected-id 0x4ba00477"
Info : JTAG tap: auto0.tap tap/device found: 0x4ba00477 (mfg: 0x23b (ARM Ltd), part: 0xba00, ver: 0x4)
Info : JTAG tap: auto1.tap tap/device found: 0x06413041 (mfg: 0x020 (STMicroelectronics), part: 0x6413, ver: 0x0)
```

That's two TAPs: an ARM debug port and ST's boundary scan TAP, the usual pair on an STM32F4 in JTAG mode.

## Decoding an IDCODE

::figure[An IDCODE split into its fields: version, part number, JEDEC manufacturer and a final bit that's always 1.]{src="./idcode.svg" alt="The 32 bits of 0x4BA00477. Bits 31 to 28 are the version, 0x4. Bits 27 to 12 are the part number, 0xBA00. Bits 11 to 1 are the JEDEC manufacturer, 0x23B, which is ARM. Bit 0 is always 1. A note explains that 0x23B splits into a continuation count (0x4, bank 5) and an ID (0x3B), which JEDEC JEP106 lists as ARM, so this is an ARM JTAG debug port, version 4; a tool scanning unknown pins looks for exactly this shape."}

| Bits | Field |
| --- | --- |
| 31–28 | Version |
| 27–12 | Part number |
| 11–1 | Manufacturer: bits 11–8 count JEDEC continuation codes (the bank), bits 7–1 the ID within the bank |
| 0 | Always 1 |

The manufacturer code comes from **JEDEC JEP106**, the same list behind the [JEDEC IDs](term:jedec-id) of flash chips. Common ones: `0x23B` ARM, `0x020` STMicroelectronics, `0x015` NXP (Philips), `0x049` Xilinx, `0x06E` Altera/Intel FPGAs, `0x017` Texas Instruments. An IDCODE identifies a part even when its marking has been sanded off.

## Boundary scan

Every pin of a boundary-scan-capable chip passes through a **boundary scan cell**. Chained together, the cells form the **boundary scan register**, often hundreds of bits long. Its layout is described in the chip's **BSDL** file (Boundary Scan Description Language, a VHDL subset published by the chip maker):

| BSDL section | Tells you |
| --- | --- |
| `INSTRUCTION_LENGTH` and `INSTRUCTION_OPCODE` | The IR size and the codes for BYPASS, IDCODE, SAMPLE, EXTEST |
| `IDCODE_REGISTER` | The expected IDCODE |
| `BOUNDARY_LENGTH` | Cells in the boundary register |
| `BOUNDARY_REGISTER` | For each cell: which pin, input or output or control, and its safe value |

With the BSDL and a tool such as **UrJTAG** (or OpenOCD's `irscan` and `drscan` for low-level work), you can:

- **SAMPLE**: take snapshots of every pin's level while the chip runs normally. It's a slow, many-channel logic analyzer, useful for finding which pins a bus uses or what a strap reads at boot.
- **EXTEST**: drive pins yourself, with the chip's logic disconnected from them. Toggling a pin and watching where it appears on the board with a multimeter traces connections ([Tracing connections](lesson:pcb-reverse-engineering/tracing-connections)). It's also possible, slowly, to bit-bang a bus through a chip's pins, for example to talk to an attached flash chip that has no other route.

EXTEST takes the pins away from the running firmware, so the device stops behaving normally while it's active. Use it only on boards you own or are authorised to test, and expect to reset the board afterwards.

## Finding the pins automatically

When a board has unlabelled pads that might be JTAG, tools like the **JTAGulator** (and open-source equivalents such as JTAGenum on a microcontroller) try every assignment of candidate pins:

| Scan | Needs | Finds |
| --- | --- | --- |
| **IDCODE scan** | TCK, TMS, TDO | Reset the TAP, clock out 32 bits, check for a plausible IDCODE (bit 0 set, a manufacturer that exists) |
| **BYPASS scan** | TCK, TMS, TDI, TDO | Shift a pattern in through TDI and see it come out delayed by one bit per device |
| **SWD scan** | SWCLK, SWDIO | Send a line reset and read DPIDR; a valid ID confirms the pair |

Set the tool's I/O voltage to the target's logic level first ([Logic levels and interfacing](lesson:electronics/logic-levels-and-interfacing)), exclude pads you've already identified as power or ground, and start slow. [Identifying unknown pins](lesson:wired-interfaces/identifying-unknown-pins) covers narrowing the candidates with a multimeter before you scan.

## Boundary scan and debug locks

A point that's easy to miss: **boundary scan and debug are separate functions** that share a port. On some chips, locking debug (readout protection, debug-disable fuses) leaves boundary scan instructions working; on others, the whole JTAG port goes. If boundary scan survives, an attacker with board access can still read and drive the chip's pins, for example to access an external flash or EEPROM through them. When you assess a device whose debug is locked, check whether its TAP still answers IDCODE and SAMPLE, and record it.

The good practice is to disable JTAG entirely in production where the chip allows it, or to use chips whose debug authentication covers the whole port, and not to rely on a locked debug port to protect external memories.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Forgetting a chip in the chain | Wrong IR lengths; nothing works | Scan the chain first and declare every TAP |
| Using EXTEST on a running device carelessly | Unexpected outputs drive motors, relays or radios | Know what each pin controls; prefer SAMPLE |
| Running a pin scan at 3.3 V on a 1.8 V board | Damage | Set the scanner's voltage |
| Assuming a locked chip's JTAG is dead | Missing boundary scan access | Test IDCODE and SAMPLE |

## Going further

- **IEEE 1149.1** and the **XJTAG** and **Corelis** boundary-scan tutorials.
- **JEDEC JEP106** for manufacturer codes.
- **UrJTAG** documentation, and BSDL files from chip makers' sites.
- **JTAGulator** documentation by Joe Grand.
- Glossary: [JTAG](term:jtag), [debug probe](term:debug-probe).

## Recap

- JTAG's TAP is a state machine on TCK and TMS; five TMS-high clocks reset it; IR scans load instructions and DR scans shift data.
- Chains link several TAPs; after reset each shifts out its 32-bit IDCODE, which OpenOCD lists.
- IDCODE = version, part number, JEDEC manufacturer and a 1 in bit 0: 0x4BA00477 is an ARM debug port.
- Boundary scan, described by BSDL, lets SAMPLE read every pin and EXTEST drive them, for tracing connections or reaching attached chips.
- JTAGulator-style IDCODE, BYPASS and SWD scans find unlabelled debug pins.
- Boundary scan can survive a debug lock: test it, and recommend disabling JTAG in production.
