---
title: OpenOCD in depth
summary: How OpenOCD is layered from adapter to target, how its interface, target and board config files fit together, the commands for halting, reading, writing and dumping, reset options for stubborn targets, TCL scripting, and a troubleshooting table for the errors you'll actually see.
minutes: 25
status: draft
---
## The tool between the probe and the chip

**OpenOCD** (Open On-Chip Debugger) is the open-source program that turns a USB debug probe into a working connection to a chip's debug port. It speaks dozens of probe types and hundreds of targets, serves GDB, and has its own command language. Most of what you did in [JTAG and SWD](lesson:wired-interfaces/jtag-and-swd) ran through it. This Lesson shows how it's put together, so that when it fails, you know which layer to fix.

::figure[OpenOCD's layers, from the USB adapter driver up to the target and flash drivers, with GDB and telnet on top. Config files build them from the bottom up.]{src="./openocd-layers.svg" alt="A stack inside OpenOCD: adapter driver (cmsis-dap, stlink, ftdi, jlink), transport (swd, jtag), debug access (DAP and TAP: ADIv5 access ports, JTAG chain), and target and flash drivers (cortex_m, stm32f4x, rp2040). GDB connects on port 3333 and telnet or scripts on ports 4444 and 6666. The adapter driver talks to a USB probe, which connects to the target chip's debug port. A note says config files build the layers bottom up: interface files pick the adapter, target files the chip, board files both."}

## Config files

OpenOCD is configured with TCL scripts, usually picked from its library:

| Kind | Example | Sets up |
| --- | --- | --- |
| `interface/*.cfg` | `interface/cmsis-dap.cfg`, `interface/stlink.cfg`, `interface/ftdi/tigard.cfg`, `interface/raspberrypi-native.cfg` | The adapter driver and its wiring |
| `target/*.cfg` | `target/stm32f4x.cfg`, `target/nrf52.cfg`, `target/rp2040.cfg`, `target/esp32.cfg` | The chip: transport, DAP, cores, work area in RAM, flash banks |
| `board/*.cfg` | `board/st_nucleo_f4.cfg` | An interface plus a target plus board-specific reset wiring |

A typical command line:

```text
$ openocd -f interface/cmsis-dap.cfg -c "transport select swd" \
          -c "adapter speed 1000" -f target/stm32f4x.cfg
```

Order matters: options that affect the adapter or transport must come before the target file, which uses them.

For an unknown chip, start with a generic Cortex-M target and let OpenOCD read the debug port's ID:

```text
$ openocd -f interface/cmsis-dap.cfg -c "transport select swd" -c "adapter speed 500" \
          -c "swd newdap chip cpu -enable" -c "dap create chip.dap -chain-position chip.cpu" \
          -c "target create chip.cpu cortex_m -dap chip.dap" -c init -c "dap info"
```

`dap info` lists the access ports and the ROM table, which identifies the core and debug components, and often the vendor from the designer code.

## Commands you'll use

Connect with `telnet localhost 4444` (or pass commands with `-c`):

| Command | Does |
| --- | --- |
| `init` | Start: connect to the adapter and target (implicit after config files) |
| `targets` | List targets and their state |
| `halt`, `resume`, `step` | Stop, continue, single-step the core |
| `reset run`, `reset halt`, `reset init` | Reset and let run, stop at the reset vector, or stop and run the target's init script |
| `reg` | Show core registers (`reg pc`, `reg sp`) |
| `mdw 0x20000000 16` | Read 16 words (also `mdh`, `mdb` for halfwords and bytes) |
| `mww 0x40020014 0x1` | Write a word (also `mwh`, `mwb`) |
| `dump_image ram.bin 0x20000000 0x20000` | Save a memory region to a file |
| `load_image file.bin 0x20000000` | Load a file into RAM |
| `flash banks`, `flash info 0` | Show flash banks and their sectors and protection |
| `flash read_bank 0 flash.bin` | Read a whole flash bank |
| `program fw.elf verify reset` | Erase, write, verify and restart |
| `dap info` | Access ports and ROM table |
| `adapter speed 1000` | Set the debug clock in kHz |

Halt before reading or writing memory that firmware is using, and before flash operations, as the Bench's SWD Labs ask you to.

## Reset options

Getting a target into a debuggable state is often the hardest step:

| Situation | Try |
| --- | --- |
| Firmware disables or repurposes the SWD pins soon after boot | Connect under reset: `reset_config srst_only srst_nogate connect_assert_srst` with the probe's reset line wired to nRESET |
| Firmware puts the core to sleep and the connection drops | Connect under reset; or lower `adapter speed` |
| `reset halt` doesn't stop at the reset vector | Some cores need hardware reset (`reset_config srst_only`) rather than the default system reset request |
| The chip is in a low-power mode with debug clocks off | Connect under reset, or set the chip's debug-in-low-power bits from a halted state |

The probe's **nRESET** line is optional for simple targets but often decisive on stubborn ones: wire it if the board exposes reset.

## Scripting

Everything OpenOCD does is a TCL command, so repetitive work becomes a script:

```tcl
# dump.tcl: halt, save RAM and flash, then let the target run again
init
halt
dump_image ram.bin 0x20000000 0x20000
flash read_bank 0 flash.bin
resume
shutdown
```

Run it with `openocd -f interface/… -f target/… -f dump.tcl`. Scripts can also be driven from Python over the **TCL RPC port (6666)**, or you can use **pyOCD**, a Python-native alternative for Cortex-M targets that's convenient for automation.

## Troubleshooting

| Error or symptom | Likely cause | Fix |
| --- | --- | --- |
| `Error connecting DP: cannot read IDR` | Wiring, power, or the wrong transport | Check ground, SWDIO and SWCLK, target power (and VTref), `transport select swd` |
| IDCODE reads as `0x00000000` or `0xFFFFFFFF` | Line stuck low or high: wrong pin, missing pull-up, no power | Measure the lines; check pin order |
| Works at 100 kHz, fails at 4 MHz | Long wires or series resistors | Lower `adapter speed` |
| Connects, then drops when firmware runs | Firmware reconfigures the debug pins or sleeps | Connect under reset |
| `Error: Target not halted` on a memory or flash command | The core is running | `halt` first |
| Flash reads fail, RAM reads work | Readout protection (STM32 RDP level 1) | Record it ([Readout protection](lesson:microcontroller-security/readout-protection)); don't regress it |
| `AP write error, reset will not halt` or no access at all | Debug locked (APPROTECT, RDP level 2, debug-disable fuses) | Record the protection state |
| `Error: open failed` for the adapter | USB permissions or driver | udev rules; check `lsusb` |

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Putting `adapter speed` after the target file | The setting is ignored or errors | Adapter and transport options first |
| Running flash commands while the core runs | Failures or corrupted writes | Halt first |
| Using `program` on a device you need intact | Original firmware erased | Dump first; write only if authorised |
| Ignoring VTref | Wrong logic levels | Wire it to the target's I/O supply |

## Going further

- **The OpenOCD User's Guide**, especially "Config File Guidelines", "Reset Configuration" and "General Commands".
- **ARM Debug Interface Architecture Specification (ADIv5/ADIv6)** for what DAPs and access ports are.
- **pyOCD** documentation for Python automation.
- Glossary: [OpenOCD](term:openocd), [debug probe](term:debug-probe), [SWD](term:swd).

## Recap

- OpenOCD layers an adapter driver, a transport, debug access and target and flash drivers; config files build them from interface to target.
- Pass adapter and transport options before the target file; use a generic Cortex-M setup and `dap info` for unknown chips.
- Core commands: halt, reset halt, reg, mdw and mww, dump_image, flash read_bank, program.
- Stubborn targets need connect-under-reset with the probe's reset line, or a slower clock.
- Scripts in TCL (or pyOCD) make dumps repeatable; the troubleshooting table maps common errors to wiring, speed, reset and protection causes.
