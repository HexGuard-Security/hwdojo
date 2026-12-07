---
title: What hardware hacking is
summary: What hardware hacking studies, where a device's weak points usually sit, and the five-phase method you will use on every target.
minutes: 6
status: published
---
## Looking below the software

Most security work treats a device as a box with a network port: you send it packets and study the replies. Hardware hacking opens the box. You study the circuit board, the chips on it, the wires between them and the firmware those chips run, and you use what you find to understand and test how the device really works.

A smart plug, a home router, a car key fob and an insulin pump are all small computers. Each has a processor, some memory, a way to store its program, and connections to the outside world. The difference from a laptop is that almost all of this sits on one board, and much of it was never meant to be seen by the user. That hidden part is where hardware hackers spend their time.

::figure[The same device, seen two ways. The user sees an app and a network port; a hardware hacker sees the software layers and the hardware they run on.]{src="./layers.svg" alt="Two columns. Under 'What the user sees': App or web interface, and Network port. Under 'What a hardware hacker sees', grouped as software: Application code, Operating system or RTOS, Bootloader; and grouped as hardware: Processor, flash and RAM; Debug ports: UART, JTAG, SWD; Buses between chips: SPI, I²C."}

## Why the hardware layer matters

Software security often assumes that an attacker cannot touch the device. Once someone has the device in hand, that assumption breaks in predictable ways:

- **Debug connections are left behind.** Engineers need a way to watch a board boot and fix it in the factory. Those connections, often a serial console or a JTAG or SWD port, frequently survive into the shipped product as a row of unpopulated pads.
- **Secrets are stored in readable chips.** Firmware, passwords, keys and certificates usually live in a flash chip. If that chip is not encrypted, reading it gives you everything the device knows.
- **Chips talk to each other in the clear.** Signals between a processor and its memory or sensors travel on copper traces you can probe.
- **Physical effects leak information.** Power use, timing and electromagnetic noise can reveal what a chip is doing. That is an advanced topic for later Paths, but it shows how far "physical access" can go.

None of these are exotic. A typical consumer device shows at least one of them, and finding it is often the fastest way in.

Hardware hacking is useful well beyond breaking things. Product teams use it to find weaknesses before release. Repair technicians and researchers use the same skills to understand devices nobody documented. Defenders need to know what an attacker with a screwdriver can do before they can decide what to protect.

## A worked example: the home router

Here is the shape of a first look at a cheap home router. You will practise each of these steps in later Lessons and Labs.

1. **Before opening it**, you look up its regulatory filings. Radio devices sold in the United States carry an FCC ID, and the public filing for that ID often includes photos of the internal board. You learn which chips are inside without touching a screwdriver.
2. **You open the case** and photograph the board. Near one edge is a row of four unpopulated holes. Four pins is a classic sign of a serial console: ground, power, transmit and receive.
3. **You identify the pins** with a multimeter. One has continuity to the board's ground plane. One sits at a steady 3.3 V. One flickers while the router boots, which suggests it is transmitting.
4. **You connect a USB-to-serial adapter** and open a terminal. At the right speed, the router's boot log scrolls past, ending in a login prompt or, sometimes, a root shell with no password at all.
5. **You write it all down**: board photos, pin assignments, the serial speed, and what the console allowed.

Nothing in that sequence required a special exploit. It required knowing where to look, how to measure, and how to connect safely.

## The method: five phases

Every target is different, but the work follows a repeatable loop. Getting used to it now will save you hours later.

::figure[The five phases form a loop: a new finding sends you back to whichever earlier phase it belongs to.]{src="./method.svg" alt="Five boxes in a row joined by arrows: Reconnaissance, Identification, Access, Exploitation, Documentation. A line runs from Documentation back under the row, with arrows up into Reconnaissance, Identification, Access and Exploitation, labelled 'New findings go back to whichever earlier phase they belong to'."}

**Reconnaissance.** Gather what is public: product manuals, regulatory filings, teardowns, firmware updates on the vendor's site, and datasheets for any chips you already know about. Time spent here is cheap compared with time spent guessing at a board.

**Identification.** Open the device and map it. Read the markings on each chip and look up its datasheet. Find test points, unpopulated headers and connectors. Work out which chip is the processor, which is the flash, and how they connect.

**Access.** Establish a way to talk to the device: a serial console, a debug port, or a direct connection to the flash chip. This is where wiring, voltage levels and speeds matter, and where a mistake can damage the board.

**Exploitation.** Use that access to do something the designers did not intend: read the firmware, change a setting, bypass a check, or recover a secret. Within an authorised engagement, this is where you prove what an attacker could do.

**Documentation.** Record what you found and how, so you or someone else can repeat it. Good notes are also your protection: they show what you did, on what, and with whose permission.

The loop matters because each phase feeds the next, and a new finding can send you back to an earlier one. Firmware you dump during exploitation sends you back to identification, this time of software components, and often reveals new interfaces to try.

## What you need to know

Hardware hacking draws on several fields at once. You do not need to master them before starting, but you will grow each one as you go:

- **Basic electronics:** voltage, current, resistance, and how to read a simple schematic.
- **Digital logic:** high and low levels, clocks, and how bits move over a wire.
- **Programming:** enough C to read firmware logic, and enough Python to automate the boring parts.
- **Computer architecture:** how a processor fetches instructions, where memory lives, and what a bootloader does.

## What this Path covers

This Path gets you ready to work. Next you will learn [the legal and ethical rules](lesson:getting-started/legal-and-ethics) that hardware hacking runs on. Then you will set up a safe bench, meet the core tools, measure with a multimeter, and use a logic analyzer and serial adapter. It ends with [your first Lab](lab:blink-serial) on hwdojo's Bench, where real firmware runs on an emulated board and you watch it talk.

## Where the skills lead

Hardware security work appears in many roles:

| Role | What they do | Where this course helps |
| --- | --- | --- |
| Product security engineer at a device maker | Reviews designs, tests products before launch, handles vulnerability reports | Every Path; especially Embedded security and Assessing a device |
| Penetration tester or consultant | Assesses clients' devices against an agreed scope | Wired interfaces, Firmware analysis, Assessing a device |
| Vulnerability researcher | Finds and discloses new vulnerabilities, often in widely used products | Firmware reverse engineering, Advanced firmware RE |
| Embedded developer | Builds firmware and boards that resist these attacks | Embedded security; seeing the attacker's view of their own design |
| Incident responder or forensic analyst | Examines compromised or seized devices | Firmware analysis, Keeping evidence |
| Certification lab engineer | Tests products against standards (Common Criteria, FIPS, PSA, ETSI EN 303 645) | Embedded security, Physical access |

## How the Paths fit together

| Path | Builds on | Gives you |
| --- | --- | --- |
| Getting started | Nothing | Safety, tools, measurement, the Bench |
| Wired interfaces | Getting started | Consoles, I2C, SPI flash, debug ports |
| PCB reverse engineering | Getting started | Reading boards, finding parts and interfaces |
| Firmware analysis | Wired interfaces | Unpacking images, finding secrets and services |
| Firmware reverse engineering | Firmware analysis | Reading and patching machine code |
| Advanced firmware RE | Firmware RE | Peripherals, RTOS, emulation, diffing, fuzzing |
| Embedded security | Wired interfaces, Firmware RE | How defences work and fail |
| Wireless basics, Smart-home radios | Getting started | Radios, from SDR to Zigbee and TLS |
| USB, Ethernet and CAN | Wired interfaces | The other buses |
| Physical access and the supply chain | Embedded security | Physical threats and verification |
| Devices and their ecosystems | Firmware analysis | Cloud, apps, updates, local services |
| Assessing a device | All of the above | Scoping, testing, evidence, reports, disclosure |

## Recap

- Hardware hacking studies a device through its physical parts: boards, chips, connections and the firmware they run.
- Physical access breaks many software assumptions, often through leftover debug ports, unencrypted flash, or readable traffic between chips.
- The work follows five phases in a loop: reconnaissance, identification, access, exploitation and documentation.
- Most first findings come from knowing where to look and how to measure, not from exotic exploits.
- Hardware security skills lead to product security, consulting, research, development, forensics and certification work; the Paths build on each other towards a full assessment.
